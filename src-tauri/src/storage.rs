use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use url::Url;

use crate::models::{
    AppSettings, EpisodeProgress, FavoriteEntry, HomeSection, UserData, UserRatingEntry,
    WatchHistoryEntry,
};

pub const DEFAULT_API_BASE_URL: &str = "https://vsmov.com/api";
const MAX_HISTORY_ENTRIES: usize = 50;

fn now_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn sanitize_secs(val: f64) -> f64 {
    if val.is_finite() && val > 0.0 {
        val
    } else {
        0.0
    }
}

/// Validate and normalize an API Base URL (allows only `http://` or `https://`, trims trailing `/`).
pub fn validate_and_normalize_base_url(input: &str) -> Result<String, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("Base API URL không được để trống.".to_string());
    }
    let parsed = Url::parse(trimmed)
        .map_err(|_| "URL không hợp lệ. Vui lòng nhập đầy đủ http:// hoặc https://".to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("Chỉ hỗ trợ giao thức http:// hoặc https://.".to_string());
    }
    if parsed.host_str().is_none() {
        return Err("URL thiếu tên miền hoặc địa chỉ IP.".to_string());
    }
    Ok(trimmed.trim_end_matches('/').to_string())
}

impl Default for UserData {
    fn default() -> Self {
        Self {
            settings: AppSettings {
                api_base_url: DEFAULT_API_BASE_URL.to_string(),
                tmdb_api_key: String::new(),
                language: "vi".to_string(),
            },
            history: Vec::new(),
            favorites: Vec::new(),
            ratings: HashMap::new(),
            workspace: HashMap::new(),
        }
    }
}

/// Local atomic JSON store for settings, watch history, and favorites.
pub struct UserStore {
    file_path: PathBuf,
    data: Mutex<UserData>,
}

impl UserStore {
    pub fn load_or_create(app_data_dir: &Path) -> Self {
        let _ = fs::create_dir_all(app_data_dir);
        let file_path = app_data_dir.join("user_data.json");
        let mut data = fs::read_to_string(&file_path)
            .ok()
            .and_then(|s| serde_json::from_str::<UserData>(&s).ok())
            .unwrap_or_default();

        if validate_and_normalize_base_url(&data.settings.api_base_url).is_err() {
            data.settings.api_base_url = DEFAULT_API_BASE_URL.to_string();
        }
        if data.settings.language != "vi" && data.settings.language != "en" {
            data.settings.language = "vi".to_string();
        }

        // Backfill per-episode map for entries saved before per-episode tracking existed
        for h in &mut data.history {
            if h.position_secs > 0.0 && !h.episodes.contains_key(&h.episode_slug) {
                h.episodes.insert(
                    h.episode_slug.clone(),
                    EpisodeProgress {
                        position_secs: h.position_secs,
                        duration_secs: h.duration_secs,
                        server_name: h.server_name.clone(),
                        updated_at: h.updated_at,
                    },
                );
            }
        }

        Self {
            file_path,
            data: Mutex::new(data),
        }
    }

    fn persist_locked(&self, data: &UserData) -> Result<(), String> {
        if let Some(parent) = self.file_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Không tạo được thư mục dữ liệu: {e}"))?;
        }
        let json = serde_json::to_string_pretty(data)
            .map_err(|e| format!("Lỗi serialize dữ liệu người dùng: {e}"))?;

        let tmp_path = self.file_path.with_extension("json.tmp");
        fs::write(&tmp_path, &json)
            .map_err(|e| format!("Không thể ghi file tạm: {e}"))?;

        if fs::rename(&tmp_path, &self.file_path).is_err() {
            // Windows fallback when target file already exists under lock/antivirus
            fs::write(&self.file_path, &json)
                .map_err(|e| format!("Không thể lưu file cấu hình: {e}"))?;
            let _ = fs::remove_file(&tmp_path);
        }
        Ok(())
    }

    pub fn get_user_data(&self) -> UserData {
        self.data.lock().unwrap().clone()
    }

    pub fn workspace_value<T: serde::de::DeserializeOwned>(&self, key: &str) -> Option<T> {
        let data = self.data.lock().unwrap();
        serde_json::from_value(data.workspace.get(key)?.clone()).ok()
    }

    pub fn save_workspace(&self, changes: HashMap<String, serde_json::Value>) -> Result<(), String> {
        let mut data = self.data.lock().unwrap();
        let mut updated = data.clone();
        updated.workspace.extend(changes);
        self.persist_locked(&updated)?;
        *data = updated;
        Ok(())
    }

    pub fn restore_backup(&self, mut backup: UserData) -> Result<UserData, String> {
        backup.settings.api_base_url = validate_and_normalize_base_url(&backup.settings.api_base_url)?;
        if backup.settings.language != "vi" && backup.settings.language != "en" {
            return Err("Unsupported backup language".into());
        }
        let mut data = self.data.lock().unwrap();
        let previous = serde_json::to_vec_pretty(&*data).map_err(|e| e.to_string())?;
        fs::write(self.file_path.with_file_name("user_data.before-restore.json"), previous)
            .map_err(|e| e.to_string())?;
        self.persist_locked(&backup)?;
        *data = backup.clone();
        Ok(backup)
    }

    pub fn cached_home(&self, base_url: &str) -> Vec<HomeSection> {
        let _guard = self.data.lock().unwrap();
        self.read_home_cache(base_url)
    }

    fn read_home_cache(&self, base_url: &str) -> Vec<HomeSection> {
        fs::read(self.file_path.with_file_name("home-cache.json"))
            .ok()
            .and_then(|bytes| serde_json::from_slice::<(String, Vec<HomeSection>)>(&bytes).ok())
            .filter(|(source, _)| source == base_url)
            .map(|(_, sections)| sections)
            .unwrap_or_default()
    }

    pub fn merge_home_cache(&self, base_url: &str, fresh: Vec<HomeSection>) -> Vec<HomeSection> {
        let _guard = self.data.lock().unwrap();
        let mut sections = self.read_home_cache(base_url);
        for section in fresh {
            if let Some(existing) = sections.iter_mut().find(|item| item.id == section.id) {
                *existing = section;
            } else {
                sections.push(section);
            }
        }
        let path = self.file_path.with_file_name("home-cache.json");
        let temp = path.with_extension("tmp");
        if let Ok(json) = serde_json::to_vec(&(base_url, &sections)) {
            if fs::write(&temp, json).is_ok() {
                let _ = fs::rename(&temp, &path);
            }
        }
        sections
    }

    pub fn get_api_base_url(&self) -> String {
        self.data.lock().unwrap().settings.api_base_url.clone()
    }

    pub fn set_api_base_url(&self, raw_url: &str) -> Result<UserData, String> {
        let normalized = validate_and_normalize_base_url(raw_url)?;
        let mut guard = self.data.lock().unwrap();
        guard.settings.api_base_url = normalized;
        self.persist_locked(&guard)?;
        Ok(guard.clone())
    }

    pub fn get_tmdb_api_key(&self) -> String {
        self.data.lock().unwrap().settings.tmdb_api_key.clone()
    }

    pub fn set_tmdb_api_key(&self, raw_key: &str) -> Result<UserData, String> {
        let trimmed = raw_key.trim().to_string();
        let mut guard = self.data.lock().unwrap();
        guard.settings.tmdb_api_key = trimmed;
        self.persist_locked(&guard)?;
        Ok(guard.clone())
    }

    pub fn get_language(&self) -> String {
        self.data.lock().unwrap().settings.language.clone()
    }

    pub fn set_language(&self, lang: &str) -> Result<UserData, String> {
        let normalized = lang.trim().to_lowercase();
        if normalized != "vi" && normalized != "en" {
            return Err("Unsupported language".to_string());
        }
        let mut guard = self.data.lock().unwrap();
        let previous = std::mem::replace(&mut guard.settings.language, normalized);
        if let Err(error) = self.persist_locked(&guard) {
            guard.settings.language = previous;
            return Err(error);
        }
        Ok(guard.clone())
    }

    pub fn record_watch_history(&self, mut entry: WatchHistoryEntry) -> Result<UserData, String> {
        let now = now_epoch_secs();
        entry.updated_at = now;
        entry.position_secs = sanitize_secs(entry.position_secs);
        entry.duration_secs = sanitize_secs(entry.duration_secs);

        let mut guard = self.data.lock().unwrap();
        let mut episodes_map = entry.episodes;

        if let Some(prev) = guard.history.iter().find(|h| h.slug == entry.slug) {
            for (ep_slug, ep_prog) in &prev.episodes {
                episodes_map
                    .entry(ep_slug.clone())
                    .or_insert_with(|| ep_prog.clone());
            }
            if prev.position_secs > 0.0 {
                episodes_map
                    .entry(prev.episode_slug.clone())
                    .or_insert_with(|| EpisodeProgress {
                        position_secs: prev.position_secs,
                        duration_secs: prev.duration_secs,
                        server_name: prev.server_name.clone(),
                        updated_at: prev.updated_at,
                    });
            }
        }

        if let Some(saved_ep) = episodes_map.get(&entry.episode_slug) {
            if entry.position_secs <= 0.0 && saved_ep.position_secs > 0.0 {
                entry.position_secs = saved_ep.position_secs;
            }
            if entry.duration_secs <= 0.0 && saved_ep.duration_secs > 0.0 {
                entry.duration_secs = saved_ep.duration_secs;
            }
        }

        if entry.position_secs > 0.0 || !episodes_map.contains_key(&entry.episode_slug) {
            episodes_map.insert(
                entry.episode_slug.clone(),
                EpisodeProgress {
                    position_secs: entry.position_secs,
                    duration_secs: entry.duration_secs,
                    server_name: entry.server_name.clone(),
                    updated_at: now,
                },
            );
        }

        entry.episodes = episodes_map;
        guard.history.retain(|h| h.slug != entry.slug);
        guard.history.insert(0, entry);
        guard.history.truncate(MAX_HISTORY_ENTRIES);
        self.persist_locked(&guard)?;
        Ok(guard.clone())
    }

    pub fn update_watch_progress(
        &self,
        slug: &str,
        episode_slug: &str,
        server_name: &str,
        position_secs: f64,
        duration_secs: f64,
    ) -> Result<UserData, String> {
        let now = now_epoch_secs();
        let pos = sanitize_secs(position_secs);
        let dur = sanitize_secs(duration_secs);

        let mut guard = self.data.lock().unwrap();
        if let Some(entry) = guard.history.iter_mut().find(|h| h.slug == slug) {
            let existing_dur = entry
                .episodes
                .get(episode_slug)
                .map(|e| e.duration_secs)
                .unwrap_or(0.0);
            let resolved_dur = if dur > 0.0 { dur } else { existing_dur };
            let resolved_server = if !server_name.trim().is_empty() {
                server_name.to_string()
            } else {
                entry.server_name.clone()
            };

            entry.episodes.insert(
                episode_slug.to_string(),
                EpisodeProgress {
                    position_secs: pos,
                    duration_secs: resolved_dur,
                    server_name: resolved_server.clone(),
                    updated_at: now,
                },
            );

            if entry.episode_slug == episode_slug {
                entry.position_secs = pos;
                if resolved_dur > 0.0 {
                    entry.duration_secs = resolved_dur;
                }
                entry.server_name = resolved_server;
                entry.updated_at = now;
            }
            self.persist_locked(&guard)?;
        }
        Ok(guard.clone())
    }

    pub fn remove_watch_history(&self, slug: &str) -> Result<UserData, String> {
        let mut guard = self.data.lock().unwrap();
        guard.history.retain(|h| h.slug != slug);
        self.persist_locked(&guard)?;
        Ok(guard.clone())
    }

    pub fn toggle_favorite(&self, mut entry: FavoriteEntry) -> Result<(bool, UserData), String> {
        let mut guard = self.data.lock().unwrap();
        let existed = guard.favorites.iter().any(|f| f.slug == entry.slug);
        let added = if existed {
            guard.favorites.retain(|f| f.slug != entry.slug);
            false
        } else {
            entry.added_at = now_epoch_secs();
            guard.favorites.insert(0, entry);
            true
        };
        self.persist_locked(&guard)?;
        Ok((added, guard.clone()))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn set_movie_rating(
        &self,
        media_key: String,
        tmdb_id: Option<u64>,
        imdb_id: Option<String>,
        media_type: String,
        title: String,
        poster_url: Option<String>,
        rating: Option<u8>,
    ) -> Result<UserData, String> {
        let clean_key = media_key.trim().to_string();
        if clean_key.is_empty() {
            return Err("media_key không được để trống.".to_string());
        }
        let clamped_rating = rating.map(|r| r.clamp(1, 10));
        let now = now_epoch_secs();

        let mut guard = self.data.lock().unwrap();
        let existing_watched = guard
            .ratings
            .get(&clean_key)
            .map(|r| r.watched)
            .unwrap_or(false);

        if clamped_rating.is_none() && !existing_watched {
            guard.ratings.remove(&clean_key);
        } else {
            let watched = existing_watched || clamped_rating.is_some();
            guard.ratings.insert(
                clean_key.clone(),
                UserRatingEntry {
                    media_key: clean_key,
                    tmdb_id,
                    imdb_id,
                    media_type,
                    title,
                    poster_url,
                    watched,
                    user_rating: clamped_rating,
                    updated_at: now,
                },
            );
        }

        self.persist_locked(&guard)?;
        Ok(guard.clone())
    }

    pub fn toggle_watched(
        &self,
        media_key: String,
        tmdb_id: Option<u64>,
        imdb_id: Option<String>,
        media_type: String,
        title: String,
        poster_url: Option<String>,
    ) -> Result<UserData, String> {
        let clean_key = media_key.trim().to_string();
        if clean_key.is_empty() {
            return Err("media_key không được để trống.".to_string());
        }
        let now = now_epoch_secs();

        let mut guard = self.data.lock().unwrap();
        let existing = guard.ratings.get(&clean_key).cloned();
        let next_watched = !existing.as_ref().map(|r| r.watched).unwrap_or(false);
        let existing_rating = existing.and_then(|r| r.user_rating);

        if !next_watched && existing_rating.is_none() {
            guard.ratings.remove(&clean_key);
        } else {
            guard.ratings.insert(
                clean_key.clone(),
                UserRatingEntry {
                    media_key: clean_key,
                    tmdb_id,
                    imdb_id,
                    media_type,
                    title,
                    poster_url,
                    watched: next_watched,
                    user_rating: existing_rating,
                    updated_at: now,
                },
            );
        }

        self.persist_locked(&guard)?;
        Ok(guard.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::collections::HashMap;

    fn make_history(slug: &str, ep_slug: &str, ep_name: &str) -> WatchHistoryEntry {
        WatchHistoryEntry {
            slug: slug.into(),
            name: slug.into(),
            origin_name: slug.into(),
            poster_url: None,
            thumb_url: None,
            episode_slug: ep_slug.into(),
            episode_name: ep_name.into(),
            server_name: "Vietsub #1".into(),
            updated_at: 0,
            position_secs: 0.0,
            duration_secs: 0.0,
            episodes: HashMap::new(),
        }
    }

    fn temp_store_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("vsmov_test_{name}_{}", now_epoch_secs()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn validates_and_normalizes_urls() {
        assert_eq!(
            validate_and_normalize_base_url("  https://vsmov.com/api/// ").unwrap(),
            "https://vsmov.com/api"
        );
        assert!(validate_and_normalize_base_url("ftp://vsmov.com/api").is_err());
        assert!(validate_and_normalize_base_url("not-a-url").is_err());
        assert!(validate_and_normalize_base_url("").is_err());
    }

    #[test]
    fn persists_history_favorites_and_settings() {
        let dir = temp_store_dir("roundtrip");
        {
            let store = UserStore::load_or_create(&dir);
            assert_eq!(store.get_api_base_url(), DEFAULT_API_BASE_URL);

            store.set_api_base_url("https://mirror.example.com/api/").unwrap();

            store
                .record_watch_history(make_history("quy-nu", "tap-1", "1"))
                .unwrap();

            // Update progress on tap-1 to 20:00 (1200s)
            store
                .update_watch_progress("quy-nu", "tap-1", "Vietsub #1", 1200.0, 2700.0)
                .unwrap();

            // Re-recording tap-1 with 0.0 preserves saved 1200.0 timestamp
            let preserved = store
                .record_watch_history(make_history("quy-nu", "tap-1", "1"))
                .unwrap();
            assert_eq!(preserved.history[0].position_secs, 1200.0);
            assert_eq!(preserved.history[0].duration_secs, 2700.0);

            // Switching to tap-2 resets position_secs to 0.0 without losing tap-1 progress
            store
                .record_watch_history(make_history("quy-nu", "tap-2", "2"))
                .unwrap();

            let (added, _) = store
                .toggle_favorite(FavoriteEntry {
                    slug: "quy-nu".into(),
                    name: "Quý Nữ".into(),
                    origin_name: "The Glory".into(),
                    poster_url: None,
                    thumb_url: None,
                    year: Some(2025),
                    added_at: 0,
                })
                .unwrap();
            assert!(added);
        }

        // Reload from disk
        let reloaded = UserStore::load_or_create(&dir);
        let data = reloaded.get_user_data();
        assert_eq!(data.settings.api_base_url, "https://mirror.example.com/api");
        assert_eq!(data.history.len(), 1);
        assert_eq!(data.history[0].episode_slug, "tap-2");
        assert_eq!(data.history[0].position_secs, 0.0);
        assert_eq!(data.history[0].episodes.get("tap-1").unwrap().position_secs, 1200.0);
        assert_eq!(data.favorites.len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn updates_and_persists_playback_progress() {
        let dir = temp_store_dir("progress");
        {
            let store = UserStore::load_or_create(&dir);
            store
                .record_watch_history(make_history("dexter", "tap-1", "1"))
                .unwrap();

            let updated = store
                .update_watch_progress("dexter", "tap-1", "Vietsub #1", 1215.5, 3643.0)
                .unwrap();
            assert_eq!(updated.history[0].position_secs, 1215.5);
            assert_eq!(updated.history[0].duration_secs, 3643.0);
        }

        let reloaded = UserStore::load_or_create(&dir);
        let data = reloaded.get_user_data();
        assert_eq!(data.history[0].position_secs, 1215.5);
        assert_eq!(data.history[0].duration_secs, 3643.0);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn preserves_progress_independently_across_episodes() {
        let dir = temp_store_dir("per_ep");
        let store = UserStore::load_or_create(&dir);

        // Watch Ep 6 up to 40:00 (2400s)
        store
            .record_watch_history(make_history("jojo-p6", "tap-6", "6"))
            .unwrap();
        store
            .update_watch_progress("jojo-p6", "tap-6", "Vietsub #1", 2400.0, 1500.0 * 2.0)
            .unwrap();

        // Switch back to Ep 5 and watch 2:00 (120s)
        store
            .record_watch_history(make_history("jojo-p6", "tap-5", "5"))
            .unwrap();
        store
            .update_watch_progress("jojo-p6", "tap-5", "Vietsub #1", 120.0, 1500.0)
            .unwrap();

        // Switch back to Ep 6 -> must restore 2400s while keeping Ep 5's 120s!
        let back_to_6 = store
            .record_watch_history(make_history("jojo-p6", "tap-6", "6"))
            .unwrap();

        assert_eq!(back_to_6.history[0].episode_slug, "tap-6");
        assert_eq!(back_to_6.history[0].position_secs, 2400.0);
        assert_eq!(
            back_to_6.history[0].episodes.get("tap-6").unwrap().position_secs,
            2400.0
        );
        assert_eq!(
            back_to_6.history[0].episodes.get("tap-5").unwrap().position_secs,
            120.0
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn persists_tmdb_key_ratings_and_watched() {
        let dir = temp_store_dir("ratings");
        {
            let store = UserStore::load_or_create(&dir);
            assert_eq!(store.get_tmdb_api_key(), "");
            assert_eq!(store.get_language(), "vi");

            assert!(store.set_language("fr").is_err());
            let lang_data = store.set_language("en").unwrap();
            assert_eq!(lang_data.settings.language, "en");

            let data = store.set_tmdb_api_key("  abc123key  ").unwrap();
            assert_eq!(data.settings.tmdb_api_key, "abc123key");

            // Toggle watched on
            let data = store
                .toggle_watched(
                    "movie:278".into(),
                    Some(278),
                    Some("tt0111161".into()),
                    "movie".into(),
                    "The Shawshank Redemption".into(),
                    None,
                )
                .unwrap();
            assert!(data.ratings.get("movie:278").unwrap().watched);
            assert_eq!(data.ratings.get("movie:278").unwrap().user_rating, None);

            // Set rating 12 (clamped to 10) preserves watched=true
            let data = store
                .set_movie_rating(
                    "movie:278".into(),
                    Some(278),
                    Some("tt0111161".into()),
                    "movie".into(),
                    "The Shawshank Redemption".into(),
                    None,
                    Some(12),
                )
                .unwrap();
            let entry = data.ratings.get("movie:278").unwrap();
            assert!(entry.watched);
            assert_eq!(entry.user_rating, Some(10));

            // Toggle watched off preserves entry while rating is set
            let data = store
                .toggle_watched(
                    "movie:278".into(),
                    Some(278),
                    Some("tt0111161".into()),
                    "movie".into(),
                    "The Shawshank Redemption".into(),
                    None,
                )
                .unwrap();
            assert!(!data.ratings.get("movie:278").unwrap().watched);
            assert_eq!(data.ratings.get("movie:278").unwrap().user_rating, Some(10));

            // Clear rating when watched=false prunes entry
            let data = store
                .set_movie_rating(
                    "movie:278".into(),
                    Some(278),
                    Some("tt0111161".into()),
                    "movie".into(),
                    "The Shawshank Redemption".into(),
                    None,
                    None,
                )
                .unwrap();
            assert!(!data.ratings.contains_key("movie:278"));

            // Save rating 9 for reload check
            store
                .set_movie_rating(
                    "tv:1396".into(),
                    Some(1396),
                    Some("tt0903747".into()),
                    "tv".into(),
                    "Breaking Bad".into(),
                    None,
                    Some(9),
                )
                .unwrap();
        }

        let reloaded = UserStore::load_or_create(&dir);
        let data = reloaded.get_user_data();
        assert_eq!(data.settings.tmdb_api_key, "abc123key");
        assert_eq!(data.settings.language, "en");
        let bb = data.ratings.get("tv:1396").unwrap();
        assert!(bb.watched);
        assert_eq!(bb.user_rating, Some(9));

        let _ = fs::remove_dir_all(&dir);
    }
}
