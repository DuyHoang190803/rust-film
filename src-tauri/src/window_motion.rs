use std::io::Cursor;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::{Manager, WebviewWindow};
use webview2_com::{
    CallDevToolsProtocolMethodCompletedHandler, CapturePreviewCompletedHandler,
    Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
};
use windows::{
    core::w,
    Win32::{
        Foundation::{COLORREF, HGLOBAL, HWND, POINT, RECT, SIZE},
        Graphics::Gdi::{
            CreateCompatibleDC, CreateDIBSection, CreateRectRgn, CreateSolidBrush, DeleteDC,
            DeleteObject, FillRect, GetStockObject, RoundRect, SelectObject, SetStretchBltMode,
            SetWindowRgn, StretchBlt, AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
            BLENDFUNCTION, DIB_RGB_COLORS, HALFTONE, HBITMAP, HDC, HGDIOBJ, NULL_PEN, SRCCOPY,
        },
        System::Com::{IStream, StructuredStorage::CreateStreamOnHGlobal, STREAM_SEEK_SET},
        UI::WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, SetWindowLongPtrW, ShowWindow, UpdateLayeredWindow,
            GWLP_HWNDPARENT, SW_SHOWNOACTIVATE, ULW_ALPHA, WS_EX_LAYERED, WS_EX_NOACTIVATE,
            WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_POPUP,
        },
    },
};

use crate::commands::{set_window_rect, MiniRect, MotionKind};
use crate::storage::UserStore;

mod compositor;

#[derive(Default)]
pub(super) struct StartupLayer(Mutex<Option<StartupWindow>>);

struct StartupWindow(isize);

impl Drop for StartupWindow {
    fn drop(&mut self) {
        let _ = unsafe { DestroyWindow(HWND(self.0 as _)) };
    }
}

impl StartupLayer {
    pub(super) fn show(&self, app: &tauri::AppHandle, store: &UserStore) -> Option<MiniRect> {
        let monitor = app
            .cursor_position()
            .ok()
            .and_then(|point| app.monitor_from_point(point.x, point.y).ok().flatten())
            .or_else(|| app.primary_monitor().ok().flatten())?;
        let scale = monitor.scale_factor();
        let work = monitor.work_area();
        let width = ((1280.0 * scale).round() as u32).min(work.size.width);
        let height = ((760.0 * scale).round() as u32).min(work.size.height);
        let rect = MiniRect {
            x: work.position.x + (work.size.width - width) as i32 / 2,
            y: work.position.y + (work.size.height - height) as i32 / 2,
            width,
            height,
            monitor: monitor.name().cloned(),
            scale,
        };
        let image = Bitmap::create(width as i32, height as i32, None)?;
        paint_startup(&image, &rect, store);
        let hwnd = new_popup(&rect, None)?;
        let splash = StartupWindow(hwnd.0 as isize);
        if !present_layered(hwnd, &image, &rect, 255) {
            return None;
        }
        let _ = unsafe { ShowWindow(hwnd, SW_SHOWNOACTIVATE) };
        *self.0.lock().unwrap() = Some(splash);
        Some(rect)
    }

    pub(super) fn attach(&self, window: &WebviewWindow, rect: &MiniRect) {
        if let (Some(layer), Ok(hwnd)) = (self.0.lock().unwrap().as_ref(), window.hwnd()) {
            set_window_rect(window, rect, true);
            unsafe { SetWindowLongPtrW(HWND(layer.0 as _), GWLP_HWNDPARENT, hwnd.0 as isize) };
        }
    }
}

pub(super) async fn finish_startup(window: &WebviewWindow) {
    if window.state::<StartupLayer>().0.lock().unwrap().is_none() {
        return;
    }
    wait_for_present(window).await;
    if capture_png(window).await.is_none() {
        let _ = capture_png(window).await;
    }
    flush_compositor().await;
    on_ui(window, |window| {
        window.state::<StartupLayer>().0.lock().unwrap().take();
    })
    .await;
}

#[derive(serde::Deserialize)]
struct StartupLayout {
    route: String,
    width: i32,
    height: i32,
    blocks: Vec<[i32; 5]>,
}

fn startup_route(page: &serde_json::Value) -> String {
    let name = page["name"].as_str().unwrap_or("home");
    match name {
        "browse" => {
            let parts = ["kind", "slug", "category", "country", "year"];
            let params = &page["params"];
            format!(
                "browse:{}",
                parts
                    .map(|key| params[key].as_str().unwrap_or(""))
                    .join(":")
            )
        }
        "search" => format!(
            "search:{}",
            page["keyword"].as_str().unwrap_or("").to_lowercase()
        ),
        "detail" => format!("detail:{}", page["slug"].as_str().unwrap_or("")),
        _ => name.to_owned(),
    }
}

fn paint_startup(image: &Bitmap, rect: &MiniRect, store: &UserStore) {
    let scale = rect.scale;
    let px = |value: i32| (value as f64 * scale).round() as i32;
    let width = (rect.width as f64 / scale) as i32;
    let height = (rect.height as f64 / scale) as i32;
    let side = if width >= 1024 { 224 } else { 64 };
    let route = startup_route(&store.workspace_value("route").unwrap_or_default());
    let scroll = store
        .workspace_value::<f64>(&format!("scroll:{route}"))
        .unwrap_or(0.0) as i32;
    let fill = |left, top, right, bottom, color| unsafe {
        let bounds = RECT {
            left: px(left),
            top: px(top),
            right: px(right),
            bottom: px(bottom),
        };
        let brush = CreateSolidBrush(COLORREF(color));
        FillRect(image.dc(), &bounds, brush);
        let _ = DeleteObject(brush.into());
    };
    fill(0, 0, width + 1, height + 1, 0x0e0b0c);
    fill(0, 0, side, height + 1, 0x1c1317);
    fill(side, 0, width, 56, 0x130e12);
    fill(side + 32, 11, (side + 416).min(width - 96), 45, 0x31262b);
    fill(20, 12, 52, 44, 0x31262b);
    for row in 0..7 {
        let y = 82 + row * 46;
        fill(26, y, 42, y + 16, 0x31262b);
        if side > 64 {
            fill(54, y + 4, 140, y + 13, 0x31262b);
        }
    }
    let left = side + 32;
    if let Some(layout) = store
        .workspace_value::<StartupLayout>("startup.layout")
        .filter(|layout| {
            layout.route == route
                && (1..=width + 16).contains(&layout.width)
                && width.abs_diff(layout.width) <= 24
                && height.abs_diff(layout.height) <= 24
                && !layout.blocks.is_empty()
        })
    {
        unsafe {
            let dc = image.dc();
            let brush = CreateSolidBrush(COLORREF(0x2b2227));
            let old_brush = SelectObject(dc, brush.into());
            let old_pen = SelectObject(dc, GetStockObject(NULL_PEN));
            for [x1, y1, x2, y2, radius] in layout.blocks.into_iter().take(96) {
                let x1 = x1.clamp(side, width);
                let x2 = x2.clamp(side, width);
                let y1 = y1.clamp(56, height);
                let y2 = y2.clamp(56, height);
                if x2 > x1 && y2 > y1 {
                    let diameter = px(radius.clamp(0, 32) * 2);
                    let _ = RoundRect(dc, px(x1), px(y1), px(x2), px(y2), diameter, diameter);
                }
            }
            SelectObject(dc, old_pen);
            SelectObject(dc, old_brush);
            let _ = DeleteObject(brush.into());
        }
        return;
    }
    if route.starts_with("browse:") || route == "mylist" {
        let gutter = if width >= 1024 { 32 } else { 20 };
        let left = side + gutter;
        let columns = if width >= 1024 { 6 } else { 4 };
        let card = ((width - left - gutter - (columns - 1) * 16 - 16) / columns).max(1);
        let tall = card * 3 / 2;
        let pitch = tall + 16;
        let start = if route == "mylist" { 216 } else { 220 } - scroll.max(0);
        if start > 125 {
            fill(left, 83, (left + 240).min(width), 112, 0x31262b);
        }
        if start > 187 {
            fill(left, start - 87, width - gutter, start - 24, 0x241c21);
        }
        let first = ((56 - start).max(0) / pitch).max(0);
        for row in first.. {
            let top = start + row * pitch;
            if top >= height {
                break;
            }
            for column in 0..columns {
                let x = left + column * (card + 16);
                fill(
                    x,
                    top.max(56),
                    x + card,
                    (top + tall).min(height).max(56),
                    0x261c20,
                );
            }
        }
        return;
    }
    fill(left, 78, left + 154, 100, 0x31262b);
    for x in (left..width - 40).step_by(266) {
        fill(x, 121, (x + 252).min(width - 24), 317, 0x261c20);
    }
    fill(left, 344, width - 24, (height - 25).max(345), 0x241c21);
    fill(left + 30, 411, (left + 410).min(width - 38), 451, 0x31262b);
}

#[link(name = "dwmapi")]
unsafe extern "system" {
    fn DwmFlush() -> i32;
}

async fn flush_compositor() {
    let _ = tokio::time::timeout(
        Duration::from_millis(300),
        tauri::async_runtime::spawn_blocking(|| unsafe { DwmFlush() }),
    )
    .await;
}

pub(super) async fn on_ui<T: Send + 'static>(
    window: &WebviewWindow,
    action: impl FnOnce(&WebviewWindow) -> T + Send + 'static,
) -> Option<T> {
    let (send, receive) = tokio::sync::oneshot::channel();
    let handle = window.clone();
    window
        .run_on_main_thread(move || {
            let _ = send.send(action(&handle));
        })
        .ok()?;
    receive.await.ok()
}

struct Frame {
    width: i32,
    height: i32,
    bgra: Vec<u8>,
}

struct PreparedFrame {
    kind: MotionKind,
    rect: MiniRect,
    captured: Instant,
    frame: Option<Frame>,
}

#[derive(Default)]
pub(super) struct MotionPreview(tokio::sync::Mutex<Option<PreparedFrame>>);

impl PreparedFrame {
    fn matches(&self, kind: MotionKind, rect: &MiniRect) -> bool {
        self.kind == kind
            && self.rect == *rect
            && self.captured.elapsed() < Duration::from_millis(650)
    }
}

impl MotionPreview {
    pub(super) async fn prepare(&self, window: &WebviewWindow, kind: MotionKind, rect: MiniRect) {
        let Ok(mut slot) = self.0.try_lock() else {
            return;
        };
        if slot
            .as_ref()
            .is_some_and(|frame| frame.matches(kind, &rect))
        {
            return;
        }
        let _ = on_ui(window, |_| compositor::warm_up()).await;
        let frame = capture(window).await;
        let captured = Instant::now();
        *slot = Some(PreparedFrame {
            kind,
            rect,
            captured,
            frame,
        });
        drop(slot);
        tokio::time::sleep(Duration::from_millis(650)).await;
        let mut slot = self.0.lock().await;
        if slot
            .as_ref()
            .is_some_and(|frame| frame.captured == captured)
        {
            slot.take();
        }
    }

    async fn take_or_capture(&self, kind: MotionKind, rect: &MiniRect) -> Option<Frame> {
        // A pending preview must never hold up a resize for the full capture timeout.
        let mut slot = tokio::time::timeout(Duration::from_millis(48), self.0.lock())
            .await
            .ok()?;
        slot.take().filter(|frame| frame.matches(kind, rect))?.frame
    }
}

async fn capture(window: &WebviewWindow) -> Option<Frame> {
    let png = capture_png(window).await?;
    tauri::async_runtime::spawn_blocking(move || decode_png(&png))
        .await
        .ok()?
}

async fn capture_png(window: &WebviewWindow) -> Option<Vec<u8>> {
    let (send, receive) = tokio::sync::oneshot::channel();
    // Capture just this WebView. Keep the image in memory and drop it after the transition.
    window
        .with_webview(move |webview| unsafe {
            let Ok(browser) = webview.controller().CoreWebView2() else {
                return;
            };
            let Ok(stream) = CreateStreamOnHGlobal(HGLOBAL::default(), true) else {
                return;
            };
            let capture_stream = stream.clone();
            let callback = CapturePreviewCompletedHandler::create(Box::new(move |status| {
                let bytes = status.ok().and_then(|()| read_capture(&capture_stream));
                let _ = send.send(bytes);
                Ok(())
            }));
            let _ = browser.CapturePreview(
                COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                &stream,
                &callback,
            );
        })
        .ok()?;
    tokio::time::timeout(Duration::from_millis(1350), receive)
        .await
        .ok()?
        .ok()?
}

fn read_capture(stream: &IStream) -> Option<Vec<u8>> {
    unsafe {
        let mut length = 0;
        stream
            .Seek(
                0,
                windows::Win32::System::Com::STREAM_SEEK_END,
                Some(&mut length),
            )
            .ok()?;
        if length == 0 || length > 64 * 1024 * 1024 {
            return None;
        }
        stream.Seek(0, STREAM_SEEK_SET, None).ok()?;
        let mut buffer = vec![0_u8; length as usize];
        let mut read = 0;
        stream
            .Read(buffer.as_mut_ptr().cast(), length as u32, Some(&mut read))
            .ok()
            .ok()?;
        (read as u64 == length).then_some(buffer)
    }
}

fn decode_png(png: &[u8]) -> Option<Frame> {
    let mut decoder = png::Decoder::new(Cursor::new(png));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().ok()?;
    let mut bytes = vec![0; reader.output_buffer_size()?];
    let details = reader.next_frame(&mut bytes).ok()?;
    let channels = details.color_type.samples();
    let bgra = bytes[..details.buffer_size()]
        .chunks_exact(channels)
        .flat_map(|p| match details.color_type {
            png::ColorType::Rgb | png::ColorType::Rgba => [p[2], p[1], p[0], 255],
            _ => [p[0], p[0], p[0], 255],
        })
        .collect();
    Some(Frame {
        width: details.width as i32,
        height: details.height as i32,
        bgra,
    })
}

struct Bitmap {
    dc: isize,
    bitmap: isize,
    previous: isize,
}

impl Bitmap {
    fn create(width: i32, height: i32, pixels: Option<&[u8]>) -> Option<Self> {
        unsafe {
            let dc = CreateCompatibleDC(None);
            if dc.0.is_null() {
                return None;
            }
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width,
                    biHeight: -height,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits = std::ptr::null_mut();
            let Ok(bitmap) = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0)
            else {
                let _ = DeleteDC(dc);
                return None;
            };
            let previous = SelectObject(dc, bitmap.into());
            if previous.0.is_null() || bits.is_null() {
                let _ = DeleteDC(dc);
                let _ = DeleteObject(bitmap.into());
                return None;
            }
            if let Some(pixels) = pixels {
                std::ptr::copy_nonoverlapping(pixels.as_ptr(), bits.cast(), pixels.len());
            }
            let _ = SetStretchBltMode(dc, HALFTONE);
            Some(Self {
                dc: dc.0 as isize,
                bitmap: bitmap.0 as isize,
                previous: previous.0 as isize,
            })
        }
    }

    fn dc(&self) -> HDC {
        HDC(self.dc as _)
    }
}

impl Drop for Bitmap {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.dc(), HGDIOBJ(self.previous as _));
            let _ = DeleteObject(HBITMAP(self.bitmap as _).into());
            let _ = DeleteDC(self.dc());
        }
    }
}

struct BitmapPopup {
    popup: isize,
    capture_width: i32,
    capture_height: i32,
    source: Bitmap,
    surface: Bitmap,
    size: Option<(u32, u32)>,
}

fn new_popup(rect: &MiniRect, owner: Option<HWND>) -> Option<HWND> {
    unsafe {
        CreateWindowExW(
            WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT,
            w!("STATIC"),
            w!(""),
            WS_POPUP,
            rect.x,
            rect.y,
            rect.width as i32,
            rect.height as i32,
            owner,
            None,
            None,
            None,
        )
        .ok()
    }
}

fn present_layered(hwnd: HWND, image: &Bitmap, rect: &MiniRect, opacity: u8) -> bool {
    let position = POINT {
        x: rect.x,
        y: rect.y,
    };
    let dimensions = SIZE {
        cx: rect.width as i32,
        cy: rect.height as i32,
    };
    let origin = POINT::default();
    let blend = BLENDFUNCTION {
        BlendOp: AC_SRC_OVER as u8,
        SourceConstantAlpha: opacity,
        ..Default::default()
    };
    unsafe {
        UpdateLayeredWindow(
            hwnd,
            None,
            Some(&position),
            Some(&dimensions),
            Some(image.dc()),
            Some(&origin),
            COLORREF(0),
            Some(&blend),
            ULW_ALPHA,
        )
        .is_ok()
    }
}

impl BitmapPopup {
    fn create(
        window: &WebviewWindow,
        from: &MiniRect,
        target: &MiniRect,
        frame: &Frame,
    ) -> Option<Self> {
        let owner = window.hwnd().ok()?;
        let source = Bitmap::create(frame.width, frame.height, Some(&frame.bgra))?;
        let surface = Bitmap::create(
            from.width.max(target.width) as i32,
            from.height.max(target.height) as i32,
            None,
        )?;
        // The owned popup follows the app's z-order and never takes keyboard focus.
        let popup = new_popup(from, Some(owner))?;
        let mut snapshot = Self {
            popup: popup.0 as isize,
            capture_width: frame.width,
            capture_height: frame.height,
            source,
            surface,
            size: None,
        };
        if !snapshot.present(from, 255) {
            return None;
        }
        let _ = unsafe { ShowWindow(popup, SW_SHOWNOACTIVATE) };
        Some(snapshot)
    }

    fn hwnd(&self) -> HWND {
        HWND(self.popup as _)
    }

    fn present(&mut self, rect: &MiniRect, opacity: u8) -> bool {
        let width = rect.width as i32;
        let height = rect.height as i32;
        let size = (rect.width, rect.height);
        if self.size != Some(size) {
            let scaled = unsafe {
                StretchBlt(
                    self.surface.dc(),
                    0,
                    0,
                    width,
                    height,
                    Some(self.source.dc()),
                    0,
                    0,
                    self.capture_width,
                    self.capture_height,
                    SRCCOPY,
                )
            };
            if !scaled.as_bool() {
                return false;
            }
            self.size = Some(size);
        }
        present_layered(self.hwnd(), &self.surface, rect, opacity)
    }
}

impl Drop for BitmapPopup {
    fn drop(&mut self) {
        let _ = unsafe { DestroyWindow(self.hwnd()) };
    }
}

enum Popup {
    Gpu(compositor::GpuPopup),
    Bitmap(BitmapPopup),
}

struct Snapshot {
    popup: Popup,
    clipped: bool,
}

impl Snapshot {
    fn create(
        window: &WebviewWindow,
        from: &MiniRect,
        target: &MiniRect,
        frame: Frame,
        animated: bool,
    ) -> Option<Self> {
        let popup = if animated {
            compositor::GpuPopup::create(window.hwnd().ok()?, from, target, &frame).map(Popup::Gpu)
        } else {
            None
        };
        let popup = match popup {
            Some(popup) => popup,
            None => Popup::Bitmap(BitmapPopup::create(window, from, target, &frame)?),
        };
        Some(Self {
            popup,
            clipped: false,
        })
    }

    fn clip_owner(&mut self, window: &WebviewWindow) -> bool {
        let Ok(hwnd) = window.hwnd() else {
            return false;
        };
        unsafe {
            let region = CreateRectRgn(0, 0, 0, 0);
            if region.0.is_null() {
                return false;
            }
            self.clipped = SetWindowRgn(hwnd, Some(region), true) != 0;
            if !self.clipped {
                let _ = DeleteObject(region.into());
            }
            self.clipped
        }
    }

    fn reveal_owner(&mut self, window: &WebviewWindow) {
        if self.clipped {
            if let Ok(hwnd) = window.hwnd() {
                self.clipped = unsafe { SetWindowRgn(hwnd, None, true) } == 0;
            }
        }
    }
}

pub(super) struct WindowMotion {
    window: WebviewWindow,
    snapshot: Arc<Mutex<Option<Snapshot>>>,
}

impl WindowMotion {
    pub(super) async fn start(
        window: &WebviewWindow,
        kind: MotionKind,
        from: &MiniRect,
        target: &MiniRect,
        animated: bool,
    ) -> Option<Self> {
        let frame = window
            .state::<MotionPreview>()
            .take_or_capture(kind, from)
            .await?;
        let guard = Self {
            window: window.clone(),
            snapshot: Arc::new(Mutex::new(None)),
        };
        let handle = guard.snapshot.clone();
        let (from, target) = (from.clone(), target.clone());
        on_ui(window, move |window| {
            let mut surface = Snapshot::create(window, &from, &target, frame, animated)?;
            if !surface.clip_owner(window) {
                return None;
            }
            *handle.lock().unwrap() = Some(surface);
            Some(())
        })
        .await??;
        Some(guard)
    }

    pub(super) async fn play(&self, from: &MiniRect, target: &MiniRect) {
        let handle = self.snapshot.clone();
        let result = on_ui(&self.window, move |_| {
            let storage = handle.lock().unwrap();
            match storage.as_ref().map(|snapshot| &snapshot.popup) {
                Some(Popup::Gpu(popup)) => Some(popup.animate()),
                _ => None,
            }
        })
        .await
        .flatten();
        if let Some(playing) = result {
            if playing {
                tokio::time::sleep(compositor::DURATION).await;
            }
            return;
        }
        let duration = compositor::DURATION;
        let started = Instant::now();
        let mut frames = tokio::time::interval(Duration::from_millis(16));
        frames.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            frames.tick().await;
            let amount = (started.elapsed().as_secs_f64() / duration.as_secs_f64()).min(1.0);
            if !self.draw(from.interpolate(target, amount), 255).await || amount == 1.0 {
                break;
            }
        }
    }

    async fn draw(&self, rect: MiniRect, opacity: u8) -> bool {
        let handle = self.snapshot.clone();
        on_ui(&self.window, move |_| {
            handle
                .lock()
                .unwrap()
                .as_mut()
                .is_some_and(|surface| match &mut surface.popup {
                    Popup::Bitmap(popup) => popup.present(&rect, opacity),
                    Popup::Gpu(_) => false,
                })
        })
        .await
            == Some(true)
    }

    pub(super) async fn jump(&self, target: &MiniRect) {
        self.draw(target.clone(), 255).await;
    }

    pub(super) async fn reveal(&self, animated: bool) {
        let handle = self.snapshot.clone();
        on_ui(&self.window, move |window| {
            if let Some(surface) = handle.lock().unwrap().as_mut() {
                surface.reveal_owner(window);
            }
        })
        .await;
        if animated {
            wait_for_present(&self.window).await;
        } else {
            // Request a composed frame at the new size before removing the snapshot in one step.
            let _ = capture_png(&self.window).await;
        }
    }
}

async fn wait_for_present(window: &WebviewWindow) {
    let (send, receive) = tokio::sync::oneshot::channel();
    let dispatched = window.with_webview(move |webview| unsafe {
        let Ok(browser) = webview.controller().CoreWebView2() else { return };
        let completed = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |_, _| {
            let _ = send.send(());
            Ok(())
        }));
        // The nested frame callback follows the paint of the new viewport.
        let _ = browser.CallDevToolsProtocolMethod(
            w!("Runtime.evaluate"),
            w!(r#"{"expression":"new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))","awaitPromise":true}"#),
            &completed,
        );
    });
    if dispatched.is_ok() {
        let _ = tokio::time::timeout(Duration::from_millis(120), receive).await;
    }
}

#[cfg(test)]
mod tests {
    use super::{decode_png, startup_route};

    #[test]
    fn matches_the_saved_browse_page_and_filters() {
        let route = serde_json::json!({
            "name": "browse",
            "params": { "kind": "genre", "slug": "hoat-hinh", "country": "nhat-ban" }
        });
        assert_eq!(startup_route(&route), "browse:genre:hoat-hinh::nhat-ban:");
        assert_eq!(startup_route(&serde_json::Value::Null), "home");
    }

    #[test]
    fn converts_browser_capture_to_opaque_bgra() {
        let mut bytes = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut bytes, 2, 1);
            encoder.set_color(png::ColorType::Rgba);
            encoder
                .write_header()
                .unwrap()
                .write_image_data(&[10, 20, 30, 128, 40, 50, 60, 255])
                .unwrap();
        }
        let frame = decode_png(&bytes).unwrap();
        assert_eq!((frame.width, frame.height), (2, 1));
        assert_eq!(frame.bgra, [30, 20, 10, 255, 60, 50, 40, 255]);
    }
}

impl Drop for WindowMotion {
    fn drop(&mut self) {
        let handle = self.snapshot.clone();
        let window = self.window.clone();
        let _ = self.window.run_on_main_thread(move || {
            if let Some(mut surface) = handle.lock().unwrap().take() {
                surface.reveal_owner(&window);
            }
        });
    }
}
