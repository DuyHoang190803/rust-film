use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{Emitter, Manager, State};

use crate::api::VsmovClient;
use crate::imdb::ImdbRatingsStore;
use crate::models::{
    ApiTestResult, BrowseParams, EpisodeMeta, FavoriteEntry, HomeSection, ImdbRatingInfo,
    MovieDetail, MovieSummary, PaginatedMovies, Pagination, SeasonItem, TaxonomiesBundle, TaxonomyItem, TmdbChartPage,
    TmdbChartParams, TmdbGenre, TmdbResolveResult, TmdbTestResult, UserData, WatchHistoryEntry,
};
use crate::storage::UserStore;
use crate::tmdb;

#[tauri::command]
pub async fn show_startup_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.show().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn finish_startup_window(window: tauri::WebviewWindow) {
    #[cfg(windows)]
    crate::window_motion::finish_startup(&window).await;
    #[cfg(not(windows))]
    let _ = window;
}

#[derive(Default)]
pub struct PointerTracker {
    task: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
}

#[tauri::command]
pub fn set_player_pointer_tracking(
    active: bool,
    window: tauri::WebviewWindow,
    tracker: State<'_, PointerTracker>,
) {
    let mut guard = tracker.task.lock().unwrap();
    if let Some(handle) = guard.take() {
        handle.abort();
    }

    if !active {
        return;
    }

    let handle = tauri::async_runtime::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_millis(100));
        let mut last_pos: Option<(f64, f64)> = None;
        let mut last_inside = None;
        let mut mini_sample = None;
        let mut last_emit = Instant::now() - Duration::from_secs(1);

        loop {
            ticker.tick().await;

            if window.is_minimized().unwrap_or(false) || !window.is_visible().unwrap_or(true) {
                continue;
            }

            let (Ok(pos), Ok(origin), Ok(size)) = (
                window.cursor_position(),
                window.inner_position(),
                window.inner_size(),
            ) else {
                continue;
            };

            remember_mini_window(&window, &mut mini_sample);
            let inside = pos.x >= origin.x as f64
                && pos.x <= origin.x as f64 + size.width as f64
                && pos.y >= origin.y as f64
                && pos.y <= origin.y as f64 + size.height as f64;

            let moved = match last_pos {
                Some((lx, ly)) => (pos.x - lx).abs() >= 2.0 || (pos.y - ly).abs() >= 2.0,
                None => true,
            };
            last_pos = inside.then_some((pos.x, pos.y));

            if last_inside != Some(inside)
                || (inside && moved && last_emit.elapsed() >= Duration::from_millis(200))
            {
                last_inside = Some(inside);
                last_emit = Instant::now();
                let _ = window.emit("player-pointer-activity", inside);
            }
        }
    });

    *guard = Some(handle);
}

#[tauri::command]
pub async fn get_home_sections(
    client: State<'_, VsmovClient>,
    store: State<'_, UserStore>,
) -> Result<Vec<HomeSection>, String> {
    let base_url = store.get_api_base_url();
    let sections = client.get_home_sections(&base_url).await?;
    store.merge_home_cache(&base_url, sections.clone());
    Ok(sections)
}

#[tauri::command]
pub fn get_cached_home_sections(store: State<'_, UserStore>) -> Vec<HomeSection> {
    store.cached_home(&store.get_api_base_url())
}

#[tauri::command]
pub async fn refresh_home_section(
    section: HomeSection,
    client: State<'_, VsmovClient>,
    store: State<'_, UserStore>,
) -> Result<HomeSection, String> {
    let base_url = store.get_api_base_url();
    let mut section = section;
    section.items = if section.id == crate::api::VIETNAM_HOME_ID {
        client.fetch_vietnamese_hot(&base_url).await?.items
    } else {
        client.browse_movies(&base_url, BrowseParams {
            kind: section.source_kind.clone(), slug: Some(section.source_slug.clone()),
            page: Some(1), limit: Some(24), ..BrowseParams::default()
        }).await?.items
    };
    store.merge_home_cache(&base_url, vec![section.clone()]);
    Ok(section)
}

#[tauri::command]
pub fn save_workspace(changes: std::collections::HashMap<String, serde_json::Value>, store: State<'_, UserStore>) -> Result<(), String> {
    store.save_workspace(changes)
}

#[tauri::command]
pub fn restore_backup(backup: UserData, store: State<'_, UserStore>) -> Result<UserData, String> {
    store.restore_backup(backup)
}

#[tauri::command]
pub async fn get_movie_detail(
    slug: String,
    client: State<'_, VsmovClient>,
    store: State<'_, UserStore>,
) -> Result<MovieDetail, String> {
    let base_url = store.get_api_base_url();
    client.get_movie_detail(&base_url, &slug).await
}

#[tauri::command]
pub async fn get_related_seasons(
    slug: String,
    client: State<'_, VsmovClient>,
    store: State<'_, UserStore>,
) -> Result<Vec<SeasonItem>, String> {
    let base_url = store.get_api_base_url();
    client.get_related_seasons(&base_url, &slug).await
}

#[tauri::command]
pub async fn get_episode_thumbnails(
    imdb_id: Option<String>,
    origin_name: String,
    season: Option<u32>,
    client: State<'_, VsmovClient>,
) -> Result<Vec<EpisodeMeta>, String> {
    Ok(client
        .get_episode_thumbnails(imdb_id.as_deref(), &origin_name, season)
        .await)
}

#[tauri::command]
pub async fn search_movies(
    keyword: String,
    page: Option<u32>,
    limit: Option<u32>,
    client: State<'_, VsmovClient>,
    store: State<'_, UserStore>,
) -> Result<PaginatedMovies, String> {
    let base_url = store.get_api_base_url();
    let page = page.unwrap_or(1).max(1);
    let limit = limit.unwrap_or(24).clamp(1, 48);
    let remote = client.search_movies(&base_url, &keyword, page, limit).await;
    if remote.as_ref().is_ok_and(|result| result.pagination.total_items > 0 || !result.items.is_empty()) {
        return remote;
    }
    let query = fold_search(keyword.trim());
    if query.chars().count() < 2 { return remote; }
    let mut seen = std::collections::HashSet::new();
    let mut matches: Vec<_> = store.cached_home(&base_url).into_iter().flat_map(|row| row.items)
        .filter(|item| (fold_search(&item.name).contains(&query) || fold_search(&item.origin_name).contains(&query))
            && seen.insert(item.slug.clone())).collect();
    let slug = query.split(|c: char| !c.is_alphanumeric()).filter(|word| !word.is_empty()).collect::<Vec<_>>().join("-");
    if slug.contains('-') && !seen.contains(&slug) {
        if let Ok(detail) = client.get_movie_detail(&base_url, &slug).await {
            if !detail.slug.is_empty() && !detail.name.is_empty() && seen.insert(detail.slug.clone()) {
                matches.insert(0, MovieSummary {
                    id: detail.id, slug: detail.slug, name: detail.name, origin_name: detail.origin_name,
                    poster_url: detail.poster_url, thumb_url: detail.thumb_url, year: detail.year,
                    tmdb_type: detail.movie_type, tmdb_id: detail.tmdb_id, tmdb_season: detail.tmdb_season,
                    imdb_id: detail.imdb_id, vote_average: detail.vote_average, modified_time: None,
                });
            }
        }
    }
    if matches.is_empty() { return remote; }
    let count = matches.len() as u32;
    Ok(PaginatedMovies {
        items: matches.into_iter().skip(((page - 1) as usize).saturating_mul(limit as usize)).take(limit as usize).collect(),
        pagination: Pagination { total_items: count, per_page: limit, current_page: page, total_pages: count.div_ceil(limit) },
    })
}

fn fold_search(text: &str) -> String {
    let letters = [("àáảãạăằắẳẵặâầấẩẫậ", 'a'), ("èéẻẽẹêềếểễệ", 'e'), ("ìíỉĩị", 'i'),
        ("òóỏõọôồốổỗộơờớởỡợ", 'o'), ("ùúủũụưừứửữự", 'u'), ("ỳýỷỹỵ", 'y'), ("đ", 'd')];
    text.to_lowercase().chars().filter(|c| !('\u{0300}'..='\u{036f}').contains(c))
        .map(|c| letters.iter().find(|(group, _)| group.contains(c)).map_or(c, |(_, a)| *a)).collect()
}

#[cfg(test)]
#[test]
fn folds_vietnamese_search_titles() {
    assert_eq!(fold_search("Hố Đen Tử Thần"), "ho den tu than");
}

#[tauri::command]
pub async fn browse_movies(
    params: BrowseParams,
    client: State<'_, VsmovClient>,
    store: State<'_, UserStore>,
) -> Result<PaginatedMovies, String> {
    let base_url = store.get_api_base_url();
    client.browse_movies(&base_url, params).await
}

#[tauri::command]
pub async fn get_taxonomies(
    client: State<'_, VsmovClient>,
    store: State<'_, UserStore>,
) -> Result<TaxonomiesBundle, String> {
    let base_url = store.get_api_base_url();
    client.get_taxonomies(&base_url).await
}

#[tauri::command]
pub async fn get_codes(
    client: State<'_, VsmovClient>,
    store: State<'_, UserStore>,
) -> Result<Vec<TaxonomyItem>, String> {
    let base_url = store.get_api_base_url();
    client.fetch_taxonomy(&base_url, "code").await
}

#[tauri::command]
pub async fn get_actors(
    client: State<'_, VsmovClient>,
    store: State<'_, UserStore>,
) -> Result<Vec<TaxonomyItem>, String> {
    let base_url = store.get_api_base_url();
    client.fetch_taxonomy(&base_url, "dien-vien").await
}

#[tauri::command]
pub fn get_user_data(store: State<'_, UserStore>) -> UserData {
    store.get_user_data()
}

#[tauri::command]
pub fn record_watch_history(
    entry: WatchHistoryEntry,
    store: State<'_, UserStore>,
) -> Result<UserData, String> {
    store.record_watch_history(entry)
}

#[tauri::command]
pub fn update_watch_progress(
    slug: String,
    episode_slug: String,
    server_name: String,
    position_secs: f64,
    duration_secs: f64,
    store: State<'_, UserStore>,
) -> Result<UserData, String> {
    store.update_watch_progress(&slug, &episode_slug, &server_name, position_secs, duration_secs)
}

#[tauri::command]
pub fn remove_watch_history(
    slug: String,
    store: State<'_, UserStore>,
) -> Result<UserData, String> {
    store.remove_watch_history(&slug)
}

#[tauri::command]
pub fn toggle_favorite(
    entry: FavoriteEntry,
    store: State<'_, UserStore>,
) -> Result<(bool, UserData), String> {
    store.toggle_favorite(entry)
}

#[tauri::command]
pub async fn update_api_base_url(
    url: String,
    client: State<'_, VsmovClient>,
    store: State<'_, UserStore>,
) -> Result<UserData, String> {
    let updated = store.set_api_base_url(&url)?;
    client.clear_cache().await;
    Ok(updated)
}

#[tauri::command]
pub async fn test_api_connection(
    url: String,
    client: State<'_, VsmovClient>,
) -> Result<ApiTestResult, String> {
    Ok(client.test_connection(&url).await)
}

#[derive(Clone)]

pub struct SavedWindowGeometry {
    was_maximized: bool,
    rect: MiniRect,
}

#[derive(Clone, Debug, PartialEq, serde::Deserialize, serde::Serialize)]
pub(super) struct MiniRect {
    pub(super) x: i32,
    pub(super) y: i32,
    pub(super) width: u32,
    pub(super) height: u32,
    pub(super) monitor: Option<String>,
    pub(super) scale: f64,
}

#[cfg(windows)]
impl MiniRect {
    pub(super) fn interpolate(&self, target: &Self, progress: f64) -> Self {
        let progress = progress.clamp(0.0, 1.0);
        let amount = progress * progress * (3.0 - 2.0 * progress);
        let lerp = |a: i32, b: i32| (a as f64 + (b as f64 - a as f64) * amount).round() as i32;
        Self {
            x: lerp(self.x, target.x),
            y: lerp(self.y, target.y),
            width: lerp(self.width as i32, target.width as i32) as u32,
            height: lerp(self.height as i32, target.height as i32) as u32,
            ..target.clone()
        }
    }
}

#[derive(Default)]
pub struct MiniPlayerState {
    saved: Mutex<Option<SavedWindowGeometry>>,
    fullscreen: Mutex<Option<SavedWindowGeometry>>,
    before_maximize: Mutex<Option<MiniRect>>,
    transition: tokio::sync::Mutex<()>,
}

fn window_rect(window: &tauri::WebviewWindow) -> Option<MiniRect> {
    let position = window.outer_position().ok()?;
    let size = window.outer_size().ok()?;
    Some(MiniRect {
        x: position.x, y: position.y, width: size.width, height: size.height,
        monitor: window.current_monitor().ok().flatten().and_then(|m| m.name().cloned()),
        scale: window.scale_factor().unwrap_or(1.0),
    })
}

fn fit_mini(rect: &mut MiniRect, monitor: &tauri::Monitor, snap: bool) {
    let work = monitor.work_area();
    let scale = monitor.scale_factor();
    let ratio = scale / rect.scale.max(0.1);
    rect.width = ((rect.width as f64 * ratio) as u32).clamp(1, work.size.width.max(1));
    rect.height = ((rect.height as f64 * ratio) as u32).clamp(1, work.size.height.max(1));
    let left = work.position.x;
    let top = work.position.y;
    let right = left + (work.size.width - rect.width) as i32;
    let bottom = top + (work.size.height - rect.height) as i32;
    (rect.x, rect.y) = fit_origin(rect.x, rect.y, left, top, right, bottom);
    if snap {
        let distance = (14.0 * scale).round() as i32;
        if rect.x - left <= distance { rect.x = left; }
        if right - rect.x <= distance { rect.x = right; }
        if rect.y - top <= distance { rect.y = top; }
        if bottom - rect.y <= distance { rect.y = bottom; }
    }
    rect.monitor = monitor.name().cloned();
    rect.scale = scale;
}

fn fit_origin(x: i32, y: i32, left: i32, top: i32, right: i32, bottom: i32) -> (i32, i32) {
    (x.clamp(left, right), y.clamp(top, bottom))
}

#[test]
fn restores_window_above_taskbar_and_supports_a_monitor_left_of_primary() {
    assert_eq!(fit_origin(520, 580, 0, 0, 640, 272), (520, 272));
    assert_eq!(fit_origin(-1500, 30, -1920, 0, -1280, 272), (-1500, 30));
}

fn restore_rect(window: &tauri::WebviewWindow, mut rect: MiniRect) -> MiniRect {
    let monitor = window.available_monitors().unwrap_or_default().into_iter()
        .find(|monitor| monitor.name() == rect.monitor.as_ref())
        .or_else(|| window.current_monitor().ok().flatten())
        .or_else(|| window.primary_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        fit_mini(&mut rect, &monitor, false);
    }
    rect
}

#[cfg(windows)]
#[link(name = "user32")]
unsafe extern "system" {
    fn SetWindowPos(hwnd: isize, after: isize, x: i32, y: i32, width: i32, height: i32, flags: u32) -> i32;
    fn SystemParametersInfoW(action: u32, ui: u32, value: *mut i32, flags: u32) -> i32;
    fn GetAsyncKeyState(key: i32) -> i16;
}

pub(super) fn set_window_rect(window: &tauri::WebviewWindow, rect: &MiniRect, discard_previous_pixels: bool) {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        let flags = 0x0004 | 0x0010 | if discard_previous_pixels { 0x0100 } else { 0 };
        // Set both position and size as a single Windows composition update.
        if unsafe { SetWindowPos(hwnd.0 as isize, 0, rect.x, rect.y,
            rect.width as i32, rect.height as i32, flags) } != 0 {
            return;
        }
    }
    #[cfg(not(windows))]
    let _ = discard_previous_pixels;
    let _ = window.set_position(tauri::PhysicalPosition::new(rect.x, rect.y));
    let _ = window.set_size(tauri::PhysicalSize::new(rect.width, rect.height));
}

#[cfg(windows)]
fn motion_enabled() -> bool {
    let mut enabled = 1;
    unsafe { SystemParametersInfoW(0x1042, 0, &mut enabled, 0); }
    enabled != 0
}

#[derive(Clone, Copy)]
enum WindowLanding {
    Restored,
    Maximized,
    Fullscreen { from_mini: bool },
}

impl WindowLanding {
    fn apply(self, window: &tauri::WebviewWindow, rect: &MiniRect) -> Result<(), String> {
        if !matches!(self, Self::Fullscreen { .. }) && window.is_fullscreen().map_err(|error| error.to_string())? {
            window.set_fullscreen(false).map_err(|error| error.to_string())?;
        }
        match self {
            Self::Fullscreen { from_mini } => {
                // Windows keeps a maximized window inside the work area, including during a fullscreen style change.
                if window.is_maximized().map_err(|error| error.to_string())? {
                    window.unmaximize().map_err(|error| error.to_string())?;
                }
                if from_mini {
                    // On Windows, setting a minimum size also resizes and unmaximizes the window.
                    window.set_min_size(Some(tauri::LogicalSize::new(960.0, 600.0)))
                        .map_err(|error| error.to_string())?;
                }
                window.set_always_on_top(false).map_err(|error| error.to_string())?;
                let monitor_position = tauri::PhysicalPosition::new(
                    f64::from(rect.x) + f64::from(rect.width) / 2.0,
                    f64::from(rect.y) + f64::from(rect.height) / 2.0,
                );
                window.set_fullscreen_on_monitor(monitor_position).map_err(|error| error.to_string())
            }
            Self::Maximized => {
                if window.current_monitor().ok().flatten().and_then(|monitor| monitor.name().cloned()) != rect.monitor {
                    set_window_rect(window, rect, false);
                }
                window.maximize().map_err(|error| error.to_string())
            }
            Self::Restored => {
                if window.is_maximized().unwrap_or(false) {
                    window.unmaximize().map_err(|error| error.to_string())?;
                }
                set_window_rect(window, rect, false);
                Ok(())
            }
        }
    }
}

#[derive(Clone, Copy, PartialEq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MotionKind {
    Mini,
    Fullscreen,
    Maximize,
}

#[tauri::command]
pub async fn prepare_window_motion(kind: MotionKind, window: tauri::WebviewWindow) {
    #[cfg(windows)]
    {
        let state = window.state::<MiniPlayerState>();
        let Ok(transition) = state.transition.try_lock() else { return };
        let rect = window_rect(&window);
        drop(transition);
        if let Some(rect) = rect {
            window.state::<crate::window_motion::MotionPreview>().prepare(&window, kind, rect).await;
        }
    }
    #[cfg(not(windows))]
    let _ = (kind, window);
}

async fn animate_window(
    window: &tauri::WebviewWindow,
    from: &MiniRect,
    target: &MiniRect,
    reduced_motion: bool,
    kind: MotionKind,
    landing: WindowLanding,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        use crate::window_motion::{on_ui, WindowMotion};
        let animated = !reduced_motion && motion_enabled();
        let motion = if from != target {
            WindowMotion::start(window, kind, from, target, animated).await
        } else {
            None
        };
        let rect = target.clone();
        let result = on_ui(window, move |window| landing.apply(window, &rect))
            .await
            .ok_or_else(|| "Cannot update the window".to_owned())?;
        if let Some(motion) = motion.filter(|_| result.is_ok()) {
            if animated {
                motion.play(from, target).await;
            } else {
                motion.jump(target).await;
            }
            motion.reveal(animated).await;
        }
        result
    }
    #[cfg(not(windows))]
    {
        let _ = (from, reduced_motion, kind);
        landing.apply(window, target)
    }
}

fn remember_mini_window(window: &tauri::WebviewWindow, sample: &mut Option<(MiniRect, Instant)>) {
    let state = window.state::<MiniPlayerState>();
    let Ok(_transition) = state.transition.try_lock() else { return };
    if state.saved.lock().unwrap().is_none() || window.is_minimized().unwrap_or(false) || window.is_maximized().unwrap_or(false) {
        *sample = None;
        return;
    }
    let Some(rect) = window_rect(window) else { return };
    match sample {
        Some((last, at)) if *last == rect => {
            if at.elapsed() < Duration::from_millis(260) { return; }
        }
        _ => { *sample = Some((rect, Instant::now())); return; }
    }
    #[cfg(windows)]
    if unsafe { GetAsyncKeyState(1) } < 0 { return; }

    let monitor = window.current_monitor().ok().flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let mut target = rect.clone();
    if let Some(monitor) = monitor {
        fit_mini(&mut target, &monitor, true);
        if (target.x, target.y, target.width, target.height) != (rect.x, rect.y, rect.width, rect.height) {
            let handle = window.clone();
            let snapped = target.clone();
            let _ = window.run_on_main_thread(move || set_window_rect(&handle, &snapped, false));
        }
    }
    let store = window.state::<UserStore>();
    if store.workspace_value::<MiniRect>("mini.geometry").as_ref() != Some(&target) {
        let _ = store.save_workspace([("mini.geometry".into(), serde_json::json!(target))].into());
    }
}

#[tauri::command]
pub async fn set_mini_player_mode(enabled: bool, reduced_motion: bool, window: tauri::WebviewWindow) -> Result<bool, String> {
    let state = window.state::<MiniPlayerState>();
    let _transition = state.transition.lock().await;
    if enabled == state.saved.lock().unwrap().is_some() { return Ok(enabled); }

    let store = window.state::<UserStore>();
    let from = window_rect(&window).ok_or_else(|| "Cannot read window geometry".to_string())?;
    if enabled {
        let previous_fullscreen = state.fullscreen.lock().unwrap().clone();
        let was_maximized = window.is_maximized().unwrap_or(false);
        let previous = previous_fullscreen.unwrap_or_else(|| SavedWindowGeometry { was_maximized, rect: from.clone() });
        let _ = window.set_min_size(Some(tauri::LogicalSize::new(360.0, 202.0)));
        let saved = store.workspace_value::<MiniRect>("mini.geometry");
        let monitor = saved.as_ref().and_then(|rect| {
            let name = rect.monitor.as_ref()?;
            window.available_monitors().ok()?.into_iter().find(|m| m.name() == Some(name))
        }).or_else(|| window.current_monitor().ok().flatten())
          .or_else(|| window.primary_monitor().ok().flatten());
        let mut target = saved.unwrap_or_else(|| {
            let scale = monitor.as_ref().map_or(from.scale, |m| m.scale_factor());
            let mut target = MiniRect { width: (540.0 * scale) as u32, height: (304.0 * scale) as u32, scale, ..from.clone() };
            if let Some(monitor) = &monitor {
                let work = monitor.work_area();
                target.x = work.position.x + work.size.width as i32 - target.width as i32 - 18;
                target.y = work.position.y + work.size.height as i32 - target.height as i32 - 18;
            }
            target
        });
        if let Some(monitor) = &monitor { fit_mini(&mut target, monitor, false); }
        animate_window(&window, &from, &target, reduced_motion, MotionKind::Mini, WindowLanding::Restored).await?;
        *state.saved.lock().unwrap() = Some(previous);
        state.fullscreen.lock().unwrap().take();
        window.set_always_on_top(store.workspace_value("mini.pinned").unwrap_or(true)).map_err(|e| e.to_string())?;
    } else {
        let previous = state.saved.lock().unwrap().take().unwrap();
        let _ = store.save_workspace([("mini.geometry".into(), serde_json::json!(from))].into());
        let target = restore_rect(&window, previous.rect);
        let landing = if previous.was_maximized { WindowLanding::Maximized } else { WindowLanding::Restored };
        animate_window(&window, &from, &target, reduced_motion, MotionKind::Mini, landing).await?;
        let _ = window.set_always_on_top(false);
        let _ = window.set_min_size(Some(tauri::LogicalSize::new(960.0, 600.0)));
    }
    Ok(enabled)
}

fn display_rect(window: &tauri::WebviewWindow, fullscreen: bool) -> Result<MiniRect, String> {
    let monitor = window.current_monitor().ok().flatten()
        .or_else(|| window.primary_monitor().ok().flatten())
        .ok_or_else(|| "Cannot locate the display".to_string())?;
    let work = monitor.work_area();
    let (pos, size) = if fullscreen { (monitor.position(), monitor.size()) }
        else { (&work.position, &work.size) };
    Ok(MiniRect { x: pos.x, y: pos.y, width: size.width, height: size.height,
        monitor: monitor.name().cloned(), scale: monitor.scale_factor() })
}

#[tauri::command]
pub async fn set_player_fullscreen(enabled: bool, reduced_motion: bool, window: tauri::WebviewWindow) -> Result<bool, String> {
    let state = window.state::<MiniPlayerState>();
    let _transition = state.transition.lock().await;
    if enabled == state.fullscreen.lock().unwrap().is_some() { return Ok(enabled); }
    let from = window_rect(&window).ok_or_else(|| "Cannot read window geometry".to_string())?;
    if enabled {
        let target = display_rect(&window, true)?;
        let was_maximized = window.is_maximized().unwrap_or(false);
        let previous_mini = state.saved.lock().unwrap().clone();
        let landing = WindowLanding::Fullscreen { from_mini: previous_mini.is_some() };
        let previous = previous_mini
            .unwrap_or_else(|| SavedWindowGeometry { was_maximized, rect: from.clone() });
        animate_window(&window, &from, &target, reduced_motion, MotionKind::Fullscreen, landing).await?;
        *state.fullscreen.lock().unwrap() = Some(previous);
        if state.saved.lock().unwrap().take().is_some() {
            let _ = window.state::<UserStore>().save_workspace([("mini.geometry".into(), serde_json::json!(from))].into());
        }
    } else {
        let previous = state.fullscreen.lock().unwrap().clone().unwrap();
        let landing = if previous.was_maximized { WindowLanding::Maximized } else { WindowLanding::Restored };
        let target = restore_rect(&window, previous.rect);
        animate_window(&window, &from, &target, reduced_motion, MotionKind::Fullscreen, landing).await?;
        state.fullscreen.lock().unwrap().take();
    }
    Ok(enabled)
}

#[tauri::command]
pub async fn toggle_animated_maximize(reduced_motion: bool, window: tauri::WebviewWindow) -> Result<(), String> {
    let state = window.state::<MiniPlayerState>();
    let _transition = state.transition.lock().await;
    let from = window_rect(&window).ok_or_else(|| "Cannot read window geometry".to_string())?;
    if window.is_maximized().map_err(|e| e.to_string())? {
        let previous = state.before_maximize.lock().unwrap().take();
        if let Some(target) = previous {
            let target = restore_rect(&window, target);
            animate_window(&window, &from, &target, reduced_motion, MotionKind::Maximize, WindowLanding::Restored).await?;
        } else {
            window.unmaximize().map_err(|e| e.to_string())?;
        }
    } else {
        let target = display_rect(&window, false)?;
        *state.before_maximize.lock().unwrap() = Some(from.clone());
        animate_window(&window, &from, &target, reduced_motion, MotionKind::Maximize, WindowLanding::Maximized).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn clear_cache(client: State<'_, VsmovClient>) -> Result<(), String> {
    client.clear_cache().await;
    Ok(())
}

#[tauri::command]
pub async fn update_tmdb_api_key(
    key: String,
    client: State<'_, VsmovClient>,
    store: State<'_, UserStore>,
) -> Result<UserData, String> {
    let updated = store.set_tmdb_api_key(&key)?;
    client.clear_cache().await;
    Ok(updated)
}

#[tauri::command]
pub async fn test_tmdb_key(
    key: String,
    client: State<'_, VsmovClient>,
) -> Result<TmdbTestResult, String> {
    Ok(tmdb::test_key(&client, &key).await)
}

fn tmdb_lang(store: &UserStore) -> &'static str {
    if store.get_language() == "en" {
        "en-US"
    } else {
        "vi-VN"
    }
}

#[tauri::command]
pub fn update_language(language: String, store: State<'_, UserStore>) -> Result<UserData, String> {
    store.set_language(&language)
}

#[tauri::command]
pub async fn get_tmdb_genres(
    media_type: String,
    client: State<'_, VsmovClient>,
    store: State<'_, UserStore>,
) -> Result<Vec<TmdbGenre>, String> {
    let key = store.get_tmdb_api_key();
    let lang = tmdb_lang(&store);
    tmdb::get_genres(&client, &key, &media_type, lang).await
}

#[tauri::command]
pub async fn get_tmdb_chart(
    params: TmdbChartParams,
    client: State<'_, VsmovClient>,
    imdb: State<'_, ImdbRatingsStore>,
    store: State<'_, UserStore>,
) -> Result<TmdbChartPage, String> {
    let key = store.get_tmdb_api_key();
    let lang = tmdb_lang(&store);
    tmdb::get_chart(&client, &imdb, &key, params, lang).await
}

#[tauri::command]
pub async fn resolve_tmdb_to_vsmov(
    tmdb_id: u64,
    media_type: String,
    title: String,
    original_title: String,
    imdb_id: Option<String>,
    client: State<'_, VsmovClient>,
    store: State<'_, UserStore>,
) -> Result<TmdbResolveResult, String> {
    let base_url = store.get_api_base_url();
    let api_key = store.get_tmdb_api_key();
    tmdb::resolve_to_vsmov(
        &client,
        &base_url,
        &api_key,
        tmdb_id,
        &media_type,
        &title,
        &original_title,
        imdb_id.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn get_imdb_rating(
    imdb_id: String,
    client: State<'_, VsmovClient>,
    imdb: State<'_, ImdbRatingsStore>,
) -> Result<Option<ImdbRatingInfo>, String> {
    imdb.lookup(client.http_client(), &imdb_id).await
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn set_movie_rating(
    media_key: String,
    tmdb_id: Option<u64>,
    imdb_id: Option<String>,
    media_type: String,
    title: String,
    poster_url: Option<String>,
    rating: Option<u8>,
    store: State<'_, UserStore>,
) -> Result<UserData, String> {
    store.set_movie_rating(
        media_key, tmdb_id, imdb_id, media_type, title, poster_url, rating,
    )
}

#[tauri::command]
pub fn toggle_watched(
    media_key: String,
    tmdb_id: Option<u64>,
    imdb_id: Option<String>,
    media_type: String,
    title: String,
    poster_url: Option<String>,
    store: State<'_, UserStore>,
) -> Result<UserData, String> {
    store.toggle_watched(media_key, tmdb_id, imdb_id, media_type, title, poster_url)
}
