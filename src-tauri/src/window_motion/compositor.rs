use std::{cell::RefCell, collections::HashMap, time::Duration};

use windows::{
    core::{w, Error, Interface, Result},
    Win32::{
        Foundation::{HMODULE, HWND, POINT},
        Graphics::{
            Direct2D::{
                Common::{
                    D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_PIXEL_FORMAT, D2D_RECT_F, D2D_SIZE_U,
                },
                D2D1CreateDevice, ID2D1DeviceContext, D2D1_BITMAP_PROPERTIES1,
                D2D1_INTERPOLATION_MODE_LINEAR,
            },
            Direct3D::{D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP},
            Direct3D11::{D3D11CreateDevice, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_SDK_VERSION},
            DirectComposition::{
                DCompositionCreateDevice2, IDCompositionAnimation, IDCompositionDesktopDevice,
                IDCompositionScaleTransform, IDCompositionTarget, IDCompositionVisual2,
                DCOMPOSITION_BITMAP_INTERPOLATION_MODE_LINEAR,
            },
            Dxgi::{
                Common::{DXGI_ALPHA_MODE_PREMULTIPLIED, DXGI_FORMAT_B8G8R8A8_UNORM},
                IDXGIDevice,
            },
        },
        UI::WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, ShowWindow, SW_SHOWNOACTIVATE, WS_EX_NOACTIVATE,
            WS_EX_NOREDIRECTIONBITMAP, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_POPUP,
        },
    },
};

use super::{Frame, MiniRect};

pub(super) const DURATION: Duration = Duration::from_millis(210);

struct Device {
    composition: IDCompositionDesktopDevice,
}

struct Layer {
    _target: IDCompositionTarget,
    visual: IDCompositionVisual2,
    scale: IDCompositionScaleTransform,
    start: [f32; 4],
    end: [f32; 4],
}

thread_local! {
    static DEVICE: RefCell<Option<Device>> = const { RefCell::new(None) };
    static LAYERS: RefCell<HashMap<isize, Layer>> = RefCell::new(HashMap::new());
}

fn with_device<T>(run: impl FnOnce(&Device) -> Result<T>) -> Result<T> {
    DEVICE.with_borrow_mut(|slot| {
        if slot.is_none() {
            *slot = Some(Device::new()?);
        }
        run(slot.as_ref().unwrap())
    })
}

pub(super) fn warm_up() {
    let _ = with_device(|_| Ok(()));
}

impl Device {
    fn new() -> Result<Self> {
        for driver in [D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP] {
            let mut device = None;
            let result = unsafe {
                D3D11CreateDevice(
                    None,
                    driver,
                    HMODULE::default(),
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                    None,
                    D3D11_SDK_VERSION,
                    Some(&mut device),
                    None,
                    None,
                )
            };
            if result.is_err() {
                continue;
            }
            let Some(device) = device else {
                continue;
            };
            let dxgi = device.cast::<IDXGIDevice>()?;
            let d2d = unsafe { D2D1CreateDevice(&dxgi, None)? };
            let composition = unsafe { DCompositionCreateDevice2(&d2d)? };
            return Ok(Self { composition });
        }
        Err(Error::from_thread())
    }

    fn add_layer(
        &self,
        hwnd: HWND,
        frame: &Frame,
        start: [f32; 4],
        end: [f32; 4],
    ) -> Result<Layer> {
        let device = &self.composition;
        let (width, height) = (frame.width as u32, frame.height as u32);
        unsafe {
            let image = device.CreateSurface(
                width,
                height,
                DXGI_FORMAT_B8G8R8A8_UNORM,
                DXGI_ALPHA_MODE_PREMULTIPLIED,
            )?;
            let mut offset = POINT::default();
            let canvas = image.BeginDraw::<ID2D1DeviceContext>(None, &mut offset)?;
            canvas.SetDpi(96.0, 96.0);
            let properties = D2D1_BITMAP_PROPERTIES1 {
                pixelFormat: D2D1_PIXEL_FORMAT {
                    format: DXGI_FORMAT_B8G8R8A8_UNORM,
                    alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
                },
                dpiX: 96.0,
                dpiY: 96.0,
                ..Default::default()
            };
            let bitmap = canvas.CreateBitmap(
                D2D_SIZE_U { width, height },
                Some(frame.bgra.as_ptr().cast()),
                width * 4,
                &properties,
            )?;
            let bounds = D2D_RECT_F {
                left: offset.x as f32,
                top: offset.y as f32,
                right: offset.x as f32 + width as f32,
                bottom: offset.y as f32 + height as f32,
            };
            canvas.DrawBitmap(
                &bitmap,
                Some(&bounds),
                1.0,
                D2D1_INTERPOLATION_MODE_LINEAR,
                None,
                None,
            );
            image.EndDraw()?;
            let visual = device.CreateVisual()?;
            let scale = device.CreateScaleTransform()?;
            visual.SetContent(&image)?;
            visual.SetBitmapInterpolationMode(DCOMPOSITION_BITMAP_INTERPOLATION_MODE_LINEAR)?;
            visual.SetOffsetX2(start[0])?;
            visual.SetOffsetY2(start[1])?;
            scale.SetScaleX2(start[2])?;
            scale.SetScaleY2(start[3])?;
            visual.SetTransform(&scale)?;
            let target = device.CreateTargetForHwnd(hwnd, true)?;
            target.SetRoot(&visual)?;
            device.Commit()?;
            Ok(Layer {
                _target: target,
                visual,
                scale,
                start,
                end,
            })
        }
    }

    fn animation(&self, start: f32, end: f32) -> Result<IDCompositionAnimation> {
        let delta = end - start;
        let t = DURATION.as_secs_f32();
        unsafe {
            let animation = self.composition.CreateAnimation()?;
            animation.AddCubic(
                0.0,
                start,
                2.2 * delta / t,
                -1.4 * delta / (t * t),
                0.2 * delta / (t * t * t),
            )?;
            animation.End(DURATION.as_secs_f64(), end)?;
            Ok(animation)
        }
    }
}

pub(super) struct GpuPopup(isize);

impl GpuPopup {
    pub(super) fn create(
        owner: HWND,
        from: &MiniRect,
        to: &MiniRect,
        frame: &Frame,
    ) -> Option<Self> {
        let left = from.x.min(to.x);
        let top = from.y.min(to.y);
        let right = (from.x + from.width as i32).max(to.x + to.width as i32);
        let bottom = (from.y + from.height as i32).max(to.y + to.height as i32);
        let transform = |rect: &MiniRect| {
            [
                (rect.x - left) as f32,
                (rect.y - top) as f32,
                rect.width as f32 / frame.width as f32,
                rect.height as f32 / frame.height as f32,
            ]
        };
        let hwnd = unsafe {
            CreateWindowExW(
                WS_EX_NOREDIRECTIONBITMAP | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT,
                w!("STATIC"),
                w!(""),
                WS_POPUP,
                left,
                top,
                right - left,
                bottom - top,
                Some(owner),
                None,
                None,
                None,
            )
            .ok()?
        };
        let popup = Self(hwnd.0 as isize);
        let layer =
            with_device(|device| device.add_layer(hwnd, frame, transform(from), transform(to)))
                .ok()?;
        LAYERS.with_borrow_mut(|layers| {
            layers.insert(popup.0, layer);
        });
        let _ = unsafe { ShowWindow(hwnd, SW_SHOWNOACTIVATE) };
        Some(popup)
    }

    pub(super) fn animate(&self) -> bool {
        LAYERS.with_borrow(|layers| {
            let Some(layer) = layers.get(&self.0) else {
                return false;
            };
            with_device(|device| unsafe {
                let [x, y, sx, sy] =
                    [0, 1, 2, 3].map(|i| device.animation(layer.start[i], layer.end[i]));
                layer.visual.SetOffsetX(&x?)?;
                layer.visual.SetOffsetY(&y?)?;
                layer.scale.SetScaleX(&sx?)?;
                layer.scale.SetScaleY(&sy?)?;
                device.composition.Commit()
            })
            .is_ok()
        })
    }
}

impl Drop for GpuPopup {
    fn drop(&mut self) {
        LAYERS.with_borrow_mut(|layers| {
            layers.remove(&self.0);
        });
        let _ = unsafe { DestroyWindow(HWND(self.0 as _)) };
    }
}
