use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::time::{Duration, SystemTime};

use flate2::read::GzDecoder;
use reqwest::Client;
use tokio::sync::Mutex;

use crate::models::ImdbRatingInfo;

const IMDB_RATINGS_URL: &str = "https://datasets.imdbws.com/title.ratings.tsv.gz";
const IMDB_CACHE_FILENAME: &str = "imdb_ratings.tsv.gz";
const IMDB_CACHE_MAX_AGE: Duration = Duration::from_secs(7 * 24 * 3600);
const MIN_VOTES_THRESHOLD: u64 = 500;

#[derive(Debug, Clone, Copy)]
struct ImdbEntry {
    rating: f32,
    votes: u64,
}

/// Lazy-loaded local store backed by the official IMDb `title.ratings.tsv.gz` dataset.
/// Never fetched on app startup; downloads on first IMDb lookup or chart load and caches for 7 days.
pub struct ImdbRatingsStore {
    file_path: PathBuf,
    map: RwLock<Option<HashMap<String, ImdbEntry>>>,
    init_lock: Mutex<()>,
}

impl ImdbRatingsStore {
    pub fn new(app_data_dir: &Path) -> Self {
        Self {
            file_path: app_data_dir.join(IMDB_CACHE_FILENAME),
            map: RwLock::new(None),
            init_lock: Mutex::new(()),
        }
    }

    /// Parses gzipped IMDb `title.ratings.tsv.gz` bytes into an in-memory map.
    fn parse_tsv_gz<R: Read>(
        reader: R,
        min_votes: u64,
    ) -> Result<HashMap<String, ImdbEntry>, String> {
        let decoder = GzDecoder::new(reader);
        let mut buf = BufReader::with_capacity(64 * 1024, decoder);
        let mut line = String::with_capacity(64);
        let mut out = HashMap::with_capacity(140_000);

        loop {
            line.clear();
            let read = buf
                .read_line(&mut line)
                .map_err(|e| format!("Lỗi giải nén dữ liệu IMDb: {e}"))?;
            if read == 0 {
                break;
            }
            let trimmed = line.trim_end_matches(['\r', '\n']);
            let mut cols = trimmed.split('\t');
            let Some(tconst) = cols.next() else { continue };
            if tconst == "tconst" || !tconst.starts_with("tt") {
                continue;
            }
            let Some(rating_str) = cols.next() else { continue };
            let Some(votes_str) = cols.next() else { continue };

            let Ok(votes) = votes_str.parse::<u64>() else { continue };
            if votes < min_votes {
                continue;
            }
            let Ok(rating) = rating_str.parse::<f32>() else { continue };
            if !(0.0..=10.0).contains(&rating) {
                continue;
            }

            out.insert(tconst.to_string(), ImdbEntry { rating, votes });
        }

        Ok(out)
    }

    fn is_disk_cache_fresh(&self) -> bool {
        let Ok(meta) = fs::metadata(&self.file_path) else {
            return false;
        };
        if meta.len() < 1024 {
            return false;
        }
        let Ok(modified) = meta.modified() else {
            return false;
        };
        let Ok(age) = SystemTime::now().duration_since(modified) else {
            return false;
        };
        age < IMDB_CACHE_MAX_AGE
    }

    async fn download_dataset(&self, http: &Client) -> Result<(), String> {
        let resp = http
            .get(IMDB_RATINGS_URL)
            .timeout(Duration::from_secs(60))
            .send()
            .await
            .map_err(|e| format!("Không tải được IMDb dataset: {e}"))?;

        if !resp.status().is_success() {
            return Err(format!("IMDb dataset trả về HTTP {}", resp.status()));
        }

        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Lỗi đọc dữ liệu IMDb dataset: {e}"))?;

        if let Some(parent) = self.file_path.parent() {
            let _ = fs::create_dir_all(parent);
        }

        let tmp = self.file_path.with_extension("tsv.gz.tmp");
        fs::write(&tmp, &bytes).map_err(|e| format!("Không thể ghi file IMDb tạm: {e}"))?;
        if fs::rename(&tmp, &self.file_path).is_err() {
            fs::write(&self.file_path, &bytes)
                .map_err(|e| format!("Không thể lưu file IMDb cache: {e}"))?;
            let _ = fs::remove_file(&tmp);
        }
        Ok(())
    }

    /// Ensures the IMDb ratings index is loaded in RAM (downloading if missing/stale).
    pub async fn ensure_loaded(&self, http: &Client) -> Result<(), String> {
        {
            let guard = self.map.read().unwrap();
            if guard.is_some() {
                return Ok(());
            }
        }

        let _init_guard = self.init_lock.lock().await;
        {
            let guard = self.map.read().unwrap();
            if guard.is_some() {
                return Ok(());
            }
        }

        if !self.is_disk_cache_fresh() {
            if let Err(err) = self.download_dataset(http).await {
                // Fall back to stale local file if it exists
                if !self.file_path.exists() {
                    return Err(err);
                }
            }
        }

        let path = self.file_path.clone();
        let parsed = tokio::task::spawn_blocking(move || {
            let file =
                fs::File::open(&path).map_err(|e| format!("Không mở được IMDb cache: {e}"))?;
            Self::parse_tsv_gz(file, MIN_VOTES_THRESHOLD)
        })
        .await
        .map_err(|e| format!("Lỗi tiến trình đọc IMDb: {e}"))??;

        let mut guard = self.map.write().unwrap();
        *guard = Some(parsed);
        Ok(())
    }

    /// Non-blocking lookup against an already-loaded index.
    pub fn lookup_if_loaded(&self, tconst: &str) -> Option<ImdbRatingInfo> {
        let normalized = tconst.trim();
        if normalized.is_empty() {
            return None;
        }
        let guard = self.map.read().unwrap();
        let map = guard.as_ref()?;
        map.get(normalized).map(|entry| ImdbRatingInfo {
            tconst: normalized.to_string(),
            rating: entry.rating,
            votes: entry.votes,
        })
    }

    /// Ensures the IMDb index is loaded and returns rating + vote count for a `tt...` ID.
    pub async fn lookup(
        &self,
        http: &Client,
        tconst: &str,
    ) -> Result<Option<ImdbRatingInfo>, String> {
        let normalized = tconst.trim();
        if normalized.is_empty() {
            return Ok(None);
        }
        self.ensure_loaded(http).await?;
        Ok(self.lookup_if_loaded(normalized))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use std::io::Write;

    #[test]
    fn parses_gzipped_imdb_tsv_and_filters_low_votes() {
        let tsv = "\
tconst\taverageRating\tnumVotes
tt0111161\t9.3\t2985000
tt0068646\t9.2\t2080000
tt9999999\t8.9\t45
bad_row
";
        let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(tsv.as_bytes()).unwrap();
        let gz_bytes = encoder.finish().unwrap();

        let map = ImdbRatingsStore::parse_tsv_gz(&gz_bytes[..], 500).unwrap();
        assert_eq!(map.len(), 2);

        let shawshank = map.get("tt0111161").unwrap();
        assert!((shawshank.rating - 9.3).abs() < 0.01);
        assert_eq!(shawshank.votes, 2_985_000);

        assert!(!map.contains_key("tt9999999"));
    }
}
