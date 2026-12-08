use std::collections::HashMap;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

/// Normalize multi-line/padded whitespace (e.g. `"Vietsub\r\n                        #1"` -> `"Vietsub #1"`).
pub fn normalize_whitespace(input: &str) -> String {
    input.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Deserialize an optional string that may arrive as `null`, `""`, or `{}` (empty JSON object).
pub fn deserialize_opt_string<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: Deserializer<'de>,
{
    let val = Option::<Value>::deserialize(deserializer)?;
    Ok(match val {
        Some(Value::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
        Some(Value::Number(n)) => Some(n.to_string()),
        _ => None,
    })
}

/// Deserialize an ID/string field that may be either a JSON string (`"2025"`) or integer (`85`).
pub fn deserialize_string_flexible<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    let val = Value::deserialize(deserializer)?;
    Ok(match val {
        Value::String(s) => s,
        Value::Number(n) => n.to_string(),
        Value::Null => String::new(),
        other => other.to_string(),
    })
}

/// Deserialize a `u32` that may arrive as a JSON number (`24`), string (`"1"`), or null (`0`).
pub fn deserialize_u32_flexible<'de, D>(deserializer: D) -> Result<u32, D::Error>
where
    D: Deserializer<'de>,
{
    let val = Option::<Value>::deserialize(deserializer)?;
    Ok(match val {
        Some(Value::Number(n)) => n.as_u64().unwrap_or(0) as u32,
        Some(Value::String(s)) => s.trim().parse::<u32>().unwrap_or(0),
        _ => 0,
    })
}

/// Deserialize an optional `u32` that may arrive as number, string, or null.
pub fn deserialize_opt_u32_flexible<'de, D>(deserializer: D) -> Result<Option<u32>, D::Error>
where
    D: Deserializer<'de>,
{
    let val = Option::<Value>::deserialize(deserializer)?;
    Ok(match val {
        Some(Value::Number(n)) => n.as_u64().map(|v| v as u32),
        Some(Value::String(s)) => s.trim().parse::<u32>().ok(),
        _ => None,
    })
}

fn resolve_image_url(raw: Option<String>, path_image: Option<&str>) -> Option<String> {
    let raw = raw?;
    if raw.starts_with("http://") || raw.starts_with("https://") {
        return Some(raw);
    }
    match path_image {
        Some(base) if !base.is_empty() => {
            let base_clean = base.trim_end_matches('/');
            let raw_clean = raw.trim_start_matches('/');
            Some(format!("{base_clean}/{raw_clean}"))
        }
        _ => Some(raw),
    }
}

// ============================================================================
// Raw VSMOV API Wire Types
// ============================================================================

#[derive(Debug, Deserialize)]
pub struct RawTmdb {
    #[serde(default, rename = "type", deserialize_with = "deserialize_opt_string")]
    pub media_type: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_string")]
    pub id: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_u32_flexible")]
    pub season: Option<u32>,
    #[serde(default, deserialize_with = "deserialize_opt_string")]
    pub vote_average: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_u32_flexible")]
    pub vote_count: Option<u32>,
}

#[derive(Debug, Deserialize)]
pub struct RawImdb {
    #[serde(default, deserialize_with = "deserialize_opt_string")]
    pub id: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct RawModified {
    #[serde(default, deserialize_with = "deserialize_opt_string")]
    pub time: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct RawMovieListItem {
    #[serde(default, rename = "_id", deserialize_with = "deserialize_string_flexible")]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub origin_name: String,
    #[serde(default)]
    pub slug: String,
    #[serde(default, deserialize_with = "deserialize_opt_string")]
    pub poster_url: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_string")]
    pub thumb_url: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_u32_flexible")]
    pub year: Option<u32>,
    #[serde(default)]
    pub tmdb: Option<RawTmdb>,
    #[serde(default)]
    pub imdb: Option<RawImdb>,
    #[serde(default)]
    pub modified: Option<RawModified>,
}

#[derive(Debug, Deserialize)]
pub struct RawPagination {
    #[serde(default, rename = "totalItems", deserialize_with = "deserialize_u32_flexible")]
    pub total_items: u32,
    #[serde(default, rename = "totalItemsPerPage", deserialize_with = "deserialize_u32_flexible")]
    pub per_page: u32,
    #[serde(default, rename = "currentPage", deserialize_with = "deserialize_u32_flexible")]
    pub current_page: u32,
    #[serde(default, rename = "totalPages", deserialize_with = "deserialize_u32_flexible")]
    pub total_pages: u32,
}

#[derive(Debug, Deserialize)]
pub struct RawMovieListResponse {
    #[serde(default)]
    pub items: Vec<RawMovieListItem>,
    #[serde(default, rename = "pathImage", deserialize_with = "deserialize_opt_string")]
    pub path_image: Option<String>,
    #[serde(default)]
    pub pagination: Option<RawPagination>,
}

#[derive(Debug, Deserialize)]
pub struct RawTaxonomyItem {
    #[serde(default, alias = "_id", deserialize_with = "deserialize_string_flexible")]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub slug: String,
}

#[derive(Debug, Default, Deserialize)]
pub struct RawTaxonomyData {
    #[serde(default)]
    pub items: Vec<RawTaxonomyItem>,
}

#[derive(Debug, Deserialize)]
pub struct RawTaxonomyResponse {
    #[serde(default)]
    pub data: RawTaxonomyData,
}

#[derive(Debug, Deserialize)]
pub struct RawEpisodeItem {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub slug: String,
    #[serde(default)]
    pub filename: String,
    #[serde(default)]
    pub link_embed: String,
}

#[derive(Debug, Deserialize)]
pub struct RawEpisodeServer {
    #[serde(default)]
    pub server_name: String,
    #[serde(default)]
    pub server_data: Vec<RawEpisodeItem>,
}

#[derive(Debug, Deserialize)]
pub struct RawMovieDetailBody {
    #[serde(default, rename = "_id", deserialize_with = "deserialize_string_flexible")]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub origin_name: String,
    #[serde(default)]
    pub slug: String,
    #[serde(default)]
    pub content: String,
    #[serde(default, rename = "type", deserialize_with = "deserialize_opt_string")]
    pub movie_type: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_string")]
    pub status: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_string")]
    pub poster_url: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_string")]
    pub thumb_url: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_string")]
    pub trailer_url: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_string")]
    pub time: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_string")]
    pub episode_current: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_string")]
    pub episode_total: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_string")]
    pub quality: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_string")]
    pub lang: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_u32_flexible")]
    pub year: Option<u32>,
    #[serde(default, deserialize_with = "deserialize_opt_u32_flexible")]
    pub view: Option<u32>,
    #[serde(default)]
    pub tmdb: Option<RawTmdb>,
    #[serde(default)]
    pub imdb: Option<RawImdb>,
    #[serde(default)]
    pub actor: Vec<String>,
    #[serde(default)]
    pub director: Vec<String>,
    #[serde(default)]
    pub category: Vec<RawTaxonomyItem>,
    #[serde(default)]
    pub country: Vec<RawTaxonomyItem>,
}

#[derive(Debug, Deserialize)]
pub struct RawMovieDetailResponse {
    pub movie: RawMovieDetailBody,
    #[serde(default)]
    pub episodes: Vec<RawEpisodeServer>,
}

// ============================================================================
// Normalized Frontend DTOs
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MovieSummary {
    pub id: String,
    pub name: String,
    pub origin_name: String,
    pub slug: String,
    pub poster_url: Option<String>,
    pub thumb_url: Option<String>,
    pub year: Option<u32>,
    pub tmdb_type: Option<String>,
    pub tmdb_id: Option<String>,
    pub tmdb_season: Option<u32>,
    pub imdb_id: Option<String>,
    pub vote_average: Option<f32>,
    pub modified_time: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Pagination {
    pub total_items: u32,
    pub per_page: u32,
    pub current_page: u32,
    pub total_pages: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PaginatedMovies {
    pub items: Vec<MovieSummary>,
    pub pagination: Pagination,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaxonomyItem {
    pub id: String,
    pub name: String,
    pub slug: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaxonomiesBundle {
    pub genres: Vec<TaxonomyItem>,
    pub countries: Vec<TaxonomyItem>,
    pub years: Vec<TaxonomyItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EpisodeItem {
    pub name: String,
    pub slug: String,
    pub filename: String,
    pub link_embed: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EpisodeServer {
    pub server_name: String,
    pub server_data: Vec<EpisodeItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MovieDetail {
    pub id: String,
    pub name: String,
    pub origin_name: String,
    pub slug: String,
    pub content: String,
    pub movie_type: Option<String>,
    pub status: Option<String>,
    pub poster_url: Option<String>,
    pub thumb_url: Option<String>,
    pub trailer_url: Option<String>,
    pub time: Option<String>,
    pub episode_current: Option<String>,
    pub episode_total: Option<String>,
    pub quality: Option<String>,
    pub lang: Option<String>,
    pub year: Option<u32>,
    pub view: Option<u32>,
    pub vote_average: Option<f32>,
    pub tmdb_id: Option<String>,
    pub tmdb_season: Option<u32>,
    pub imdb_id: Option<String>,
    pub actors: Vec<String>,
    pub directors: Vec<String>,
    pub categories: Vec<TaxonomyItem>,
    pub countries: Vec<TaxonomyItem>,
    pub episodes: Vec<EpisodeServer>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SeasonItem {
    pub slug: String,
    pub name: String,
    pub origin_name: String,
    pub season_number: Option<u32>,
    pub year: Option<u32>,
    pub poster_url: Option<String>,
    pub thumb_url: Option<String>,
    pub vote_average: Option<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EpisodeMeta {
    pub episode_number: u32,
    pub title: Option<String>,
    pub image_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HomeSection {
    pub id: String,
    pub title: String,
    pub source_kind: String,
    pub source_slug: String,
    pub items: Vec<MovieSummary>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BrowseParams {
    pub kind: String,
    pub slug: Option<String>,
    pub page: Option<u32>,
    pub limit: Option<u32>,
    pub year: Option<String>,
    pub country: Option<String>,
    pub category: Option<String>,
    pub movie_type: Option<String>,
    pub status: Option<String>,
}

// ============================================================================
// Local User Data & Settings DTOs
// ============================================================================

fn default_language() -> String {
    "vi".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    pub api_base_url: String,
    #[serde(default)]
    pub tmdb_api_key: String,
    #[serde(default = "default_language")]
    pub language: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EpisodeProgress {
    pub position_secs: f64,
    pub duration_secs: f64,
    pub server_name: String,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WatchHistoryEntry {
    pub slug: String,
    pub name: String,
    pub origin_name: String,
    pub poster_url: Option<String>,
    pub thumb_url: Option<String>,
    pub episode_slug: String,
    pub episode_name: String,
    pub server_name: String,
    pub updated_at: u64,
    #[serde(default)]
    pub position_secs: f64,
    #[serde(default)]
    pub duration_secs: f64,
    #[serde(default)]
    pub episodes: HashMap<String, EpisodeProgress>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FavoriteEntry {
    pub slug: String,
    pub name: String,
    pub origin_name: String,
    pub poster_url: Option<String>,
    pub thumb_url: Option<String>,
    pub year: Option<u32>,
    pub added_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserRatingEntry {
    pub media_key: String,
    pub tmdb_id: Option<u64>,
    pub imdb_id: Option<String>,
    pub media_type: String,
    pub title: String,
    pub poster_url: Option<String>,
    pub watched: bool,
    pub user_rating: Option<u8>,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserData {
    pub settings: AppSettings,
    pub history: Vec<WatchHistoryEntry>,
    pub favorites: Vec<FavoriteEntry>,
    #[serde(default)]
    pub ratings: HashMap<String, UserRatingEntry>,
    #[serde(default)]
    pub workspace: HashMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiTestResult {
    pub ok: bool,
    pub normalized_url: String,
    pub latency_ms: u64,
    pub sample_count: usize,
    pub error: Option<String>,
}

// ============================================================================
// IMDb Public Dataset & TMDB Chart DTOs
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImdbRatingInfo {
    pub tconst: String,
    pub rating: f32,
    pub votes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TmdbGenre {
    pub id: u32,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TmdbChartParams {
    pub chart: String,
    pub page: Option<u32>,
    pub genre_id: Option<u32>,
    pub year: Option<u32>,
    pub min_rating: Option<f32>,
    pub sort_by: Option<String>,
    pub query: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TmdbChartItem {
    pub rank: u32,
    pub tmdb_id: u64,
    pub media_type: String,
    pub title: String,
    pub original_title: String,
    pub overview: String,
    pub poster_url: Option<String>,
    pub backdrop_url: Option<String>,
    pub year: Option<u32>,
    pub release_date: Option<String>,
    pub tmdb_rating: Option<f32>,
    pub tmdb_votes: u64,
    pub imdb_id: Option<String>,
    pub imdb_rating: Option<f32>,
    pub imdb_votes: Option<u64>,
    pub genre_ids: Vec<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TmdbChartPage {
    pub chart: String,
    pub page: u32,
    pub total_pages: u32,
    pub total_results: u32,
    pub items: Vec<TmdbChartItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TmdbResolveResult {
    pub found: bool,
    pub slug: Option<String>,
    pub name: Option<String>,
    pub origin_name: Option<String>,
    pub matched_by: Option<String>,
    pub candidates: Vec<MovieSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TmdbTestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub error: Option<String>,
}

// ============================================================================
// Conversions from Raw Wire Types
// ============================================================================

fn parse_vote(tmdb: &Option<RawTmdb>) -> (Option<String>, Option<String>, Option<u32>, Option<f32>) {
    match tmdb {
        Some(t) => {
            let vote = t
                .vote_average
                .as_deref()
                .and_then(|s| s.parse::<f32>().ok())
                .filter(|&v| v > 0.0);
            (t.media_type.clone(), t.id.clone(), t.season, vote)
        }
        None => (None, None, None, None),
    }
}

pub(crate) const STEEL_BALL_RUN_IMDB_ID: &str = "tt38268282";

fn catalog_imdb_id(origin_name: &str, imdb: Option<RawImdb>) -> Option<String> {
    // The catalog reuses the 2012 series IMDb ID for Steel Ball Run.
    if origin_name
        .trim()
        .eq_ignore_ascii_case("JoJo's Bizarre Adventure - STEEL BALL RUN")
    {
        return Some(STEEL_BALL_RUN_IMDB_ID.to_string());
    }
    imdb.and_then(|entry| entry.id)
}

impl From<RawMovieListResponse> for PaginatedMovies {
    fn from(raw: RawMovieListResponse) -> Self {
        let path_image = raw.path_image.as_deref();
        let items: Vec<MovieSummary> = raw
            .items
            .into_iter()
            .map(|item| {
                let (tmdb_type, tmdb_id, tmdb_season, vote_average) = parse_vote(&item.tmdb);
                let imdb_id = catalog_imdb_id(&item.origin_name, item.imdb);
                MovieSummary {
                    id: item.id,
                    name: item.name,
                    origin_name: item.origin_name,
                    slug: item.slug,
                    poster_url: resolve_image_url(item.poster_url, path_image),
                    thumb_url: resolve_image_url(item.thumb_url, path_image),
                    year: item.year,
                    tmdb_type,
                    tmdb_id,
                    tmdb_season,
                    imdb_id,
                    vote_average,
                    modified_time: item.modified.and_then(|m| m.time),
                }
            })
            .collect();

        let count = items.len() as u32;
        let pagination = match raw.pagination {
            Some(p) => Pagination {
                total_items: p.total_items,
                per_page: if p.per_page == 0 { count.max(1) } else { p.per_page },
                current_page: if p.current_page == 0 { 1 } else { p.current_page },
                total_pages: p.total_pages.max(1),
            },
            None => Pagination {
                total_items: count,
                per_page: count.max(1),
                current_page: 1,
                total_pages: 1,
            },
        };

        Self { items, pagination }
    }
}

impl From<RawTaxonomyItem> for TaxonomyItem {
    fn from(raw: RawTaxonomyItem) -> Self {
        Self {
            id: raw.id,
            name: raw.name,
            slug: raw.slug,
        }
    }
}

impl From<RawMovieDetailResponse> for MovieDetail {
    fn from(raw: RawMovieDetailResponse) -> Self {
        let m = raw.movie;
        let (_, tmdb_id, tmdb_season, vote_average) = parse_vote(&m.tmdb);
        let imdb_id = catalog_imdb_id(&m.origin_name, m.imdb);
        let episodes = raw
            .episodes
            .into_iter()
            .filter_map(|srv| {
                let server_name = normalize_whitespace(&srv.server_name);
                let server_data: Vec<EpisodeItem> = srv
                    .server_data
                    .into_iter()
                    .filter(|ep| !ep.link_embed.trim().is_empty())
                    .map(|ep| EpisodeItem {
                        name: normalize_whitespace(&ep.name),
                        slug: ep.slug,
                        filename: ep.filename,
                        link_embed: ep.link_embed.trim().to_string(),
                    })
                    .collect();
                if server_data.is_empty() {
                    None
                } else {
                    Some(EpisodeServer {
                        server_name: if server_name.is_empty() {
                            "Server".to_string()
                        } else {
                            server_name
                        },
                        server_data,
                    })
                }
            })
            .collect();

        Self {
            id: m.id,
            name: m.name,
            origin_name: m.origin_name,
            slug: m.slug,
            content: m.content,
            movie_type: m.movie_type,
            status: m.status,
            poster_url: m.poster_url,
            thumb_url: m.thumb_url,
            trailer_url: m.trailer_url,
            time: m.time,
            episode_current: m.episode_current,
            episode_total: m.episode_total,
            quality: m.quality,
            lang: m.lang,
            year: m.year,
            view: m.view,
            vote_average,
            tmdb_id,
            tmdb_season,
            imdb_id,
            actors: m.actor,
            directors: m.director,
            categories: m.category.into_iter().map(TaxonomyItem::from).collect(),
            countries: m.country.into_iter().map(TaxonomyItem::from).collect(),
            episodes,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steel_ball_run_uses_its_own_imdb_id() {
        let old_id = || {
            Some(RawImdb {
                id: Some("tt2359704".to_string()),
            })
        };
        assert_eq!(
            catalog_imdb_id("JoJo's Bizarre Adventure - STEEL BALL RUN", old_id()).as_deref(),
            Some("tt38268282")
        );
        assert_eq!(
            catalog_imdb_id("JoJo's Bizarre Adventure - STONE OCEAN", old_id()).as_deref(),
            Some("tt2359704")
        );
    }

    #[test]
    fn parses_list_with_empty_object_poster_and_stringified_per_page() {
        let json = r#"{
            "status": true,
            "items": [
                {
                    "_id": 55211,
                    "name": "Nàng Tựa Vu Sơn",
                    "origin_name": "Desire in Reverie",
                    "slug": "nang-tua-vu-son",
                    "poster_url": {},
                    "thumb_url": "https://vsmov.com/storage/images/thumb.jpg",
                    "year": 2026,
                    "tmdb": { "type": "tv", "vote_average": "0.0" },
                    "modified": { "time": "2026-12-03T11:17:53+07:00" }
                }
            ],
            "pagination": {
                "totalItems": 2814,
                "totalItemsPerPage": "1",
                "currentPage": 1,
                "totalPages": 2814
            }
        }"#;

        let raw: RawMovieListResponse = serde_json::from_str(json).unwrap();
        let parsed = PaginatedMovies::from(raw);
        assert_eq!(parsed.items.len(), 1);
        assert_eq!(parsed.items[0].poster_url, None);
        assert_eq!(
            parsed.items[0].thumb_url.as_deref(),
            Some("https://vsmov.com/storage/images/thumb.jpg")
        );
        assert_eq!(parsed.items[0].vote_average, None); // 0.0 filtered out
        assert_eq!(parsed.pagination.per_page, 1);
        assert_eq!(parsed.pagination.total_pages, 2814);
    }

    #[test]
    fn parses_taxonomies_with_int_and_string_ids() {
        let genres_json = r#"{"status":"success","message":"","data":{"items":[{"_id":85,"name":"Action & Adventure","slug":"action-adventure"}]}}"#;
        let years_json = r#"{"status":"success","message":"","data":{"items":[{"_id":"2025","name":"2025","slug":"2025"}]}}"#;

        let genres: RawTaxonomyResponse = serde_json::from_str(genres_json).unwrap();
        let years: RawTaxonomyResponse = serde_json::from_str(years_json).unwrap();

        assert_eq!(genres.data.items[0].id, "85");
        assert_eq!(years.data.items[0].id, "2025");
    }

    #[test]
    fn parses_movie_detail_and_normalizes_server_whitespace() {
        let json = r#"{
            "status": true,
            "msg": "",
            "movie": {
                "_id": 53987,
                "name": "Quý Nữ",
                "origin_name": "The Glory",
                "slug": "quy-nu",
                "content": "Nội dung",
                "type": "series",
                "status": "completed",
                "poster_url": "https://vsmov.com/p.jpg",
                "thumb_url": "https://vsmov.com/t.jpg",
                "trailer_url": null,
                "time": "45 phút",
                "episode_current": "Hoàn Tất (30/30)",
                "episode_total": "30",
                "quality": "HD",
                "lang": "Vietsub",
                "year": 2025,
                "view": 59,
                "tmdb": { "type": "tv", "vote_average": "6.8" },
                "actor": ["Chen Duling"],
                "director": ["Yang Long"],
                "category": [{"id": 15, "name": "Chính Kịch", "slug": "chinh-kich"}],
                "country": [{"id": 13, "name": "Trung Quốc", "slug": "trung-quoc"}]
            },
            "episodes": [
                {
                    "server_name": "Vietsub\r\n                        #1",
                    "server_data": [
                        {
                            "name": "1",
                            "slug": "tap-1",
                            "filename": "1",
                            "link_embed": "https://v9.streamvsmov.com/video/abc"
                        }
                    ]
                }
            ]
        }"#;

        let raw: RawMovieDetailResponse = serde_json::from_str(json).unwrap();
        let detail = MovieDetail::from(raw);
        assert_eq!(detail.episodes.len(), 1);
        assert_eq!(detail.episodes[0].server_name, "Vietsub #1");
        assert_eq!(detail.vote_average, Some(6.8));
        assert_eq!(detail.categories[0].id, "15");
    }
}
