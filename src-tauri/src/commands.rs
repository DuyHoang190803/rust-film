use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{Emitter, State};

use crate::api::VsmovClient;
use crate::imdb::ImdbRatingsStore;
use crate::models::{
    ApiTestResult, BrowseParams, EpisodeMeta, FavoriteEntry, HomeSection, ImdbRatingInfo,
    MovieDetail, PaginatedMovies, SeasonItem, TaxonomiesBundle, TaxonomyItem, TmdbChartPage,
    TmdbChartParams, TmdbGenre, TmdbResolveResult, TmdbTestResult, UserData, WatchHistoryEntry,
};
use crate::storage::UserStore;
use crate::tmdb;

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

            let inside = pos.x >= origin.x as f64
                && pos.x <= origin.x as f64 + size.width as f64
                && pos.y >= origin.y as f64
                && pos.y <= origin.y as f64 + size.height as f64;

            if !inside {
                last_pos = None;
                continue;
            }

            let moved = match last_pos {
                Some((lx, ly)) => (pos.x - lx).abs() >= 2.0 || (pos.y - ly).abs() >= 2.0,
                None => true,
            };
            last_pos = Some((pos.x, pos.y));

            if moved && last_emit.elapsed() >= Duration::from_millis(200) {
                last_emit = Instant::now();
                let _ = window.emit("player-pointer-move", ());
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
    client.get_home_sections(&base_url).await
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
    client
        .search_movies(&base_url, &keyword, page.unwrap_or(1), limit.unwrap_or(24))
        .await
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
    pub was_maximized: bool,
    pub pos: tauri::PhysicalPosition<i32>,
    pub size: tauri::PhysicalSize<u32>,
}

#[derive(Default)]
pub struct MiniPlayerState {
    saved: Mutex<Option<SavedWindowGeometry>>,
}

#[tauri::command]
pub fn set_mini_player_mode(
    enabled: bool,
    window: tauri::WebviewWindow,
    state: State<'_, MiniPlayerState>,
) -> Result<bool, String> {
    let mut guard = state.saved.lock().unwrap();

    if enabled {
        if window.is_fullscreen().unwrap_or(false) {
            let _ = window.set_fullscreen(false);
        }

        if guard.is_none() {
            let was_maximized = window.is_maximized().unwrap_or(false);
            let pos = window
                .outer_position()
                .unwrap_or(tauri::PhysicalPosition::new(100, 100));
            let size = window
                .outer_size()
                .unwrap_or(tauri::PhysicalSize::new(1280, 760));
            *guard = Some(SavedWindowGeometry {
                was_maximized,
                pos,
                size,
            });
            if was_maximized {
                let _ = window.unmaximize();
            }
        }

        let _ = window.set_min_size(Some(tauri::LogicalSize::new(360.0, 202.0)));
        window
            .set_size(tauri::LogicalSize::new(540.0, 304.0))
            .map_err(|e| format!("Không thể thu nhỏ cửa sổ mini: {e}"))?;

        if let Ok(Some(monitor)) = window.current_monitor() {
            let scale = window.scale_factor().unwrap_or(1.0);
            let mon_pos = monitor.position();
            let mon_size = monitor.size();
            let mini_w = (540.0 * scale).round() as i32;
            let mini_h = (304.0 * scale).round() as i32;
            let margin_x = (24.0 * scale).round() as i32;
            let margin_y = (64.0 * scale).round() as i32;
            let x = (mon_pos.x + mon_size.width as i32 - mini_w - margin_x).max(mon_pos.x);
            let y = (mon_pos.y + mon_size.height as i32 - mini_h - margin_y).max(mon_pos.y);
            let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
        }

        window
            .set_always_on_top(true)
            .map_err(|e| format!("Không thể ghim cửa sổ luôn nổi: {e}"))?;
        Ok(true)
    } else {
        let _ = window.set_always_on_top(false);
        let _ = window.set_min_size(Some(tauri::LogicalSize::new(960.0, 600.0)));

        if let Some(prev) = guard.take() {
            let _ = window.set_size(prev.size);
            let _ = window.set_position(prev.pos);
            if prev.was_maximized {
                let _ = window.maximize();
            }
        }
        Ok(false)
    }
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
