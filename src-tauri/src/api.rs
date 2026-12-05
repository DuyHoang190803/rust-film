use std::collections::HashSet;
use std::time::{Duration, Instant};

use reqwest::Client;
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::Value;
use url::Url;

use crate::cache::TtlCache;
use crate::models::{
    ApiTestResult, BrowseParams, EpisodeMeta, HomeSection, MovieDetail, PaginatedMovies,
    RawMovieDetailResponse, RawMovieListResponse, RawTaxonomyResponse, SeasonItem,
    TaxonomiesBundle, TaxonomyItem,
};
use crate::storage::validate_and_normalize_base_url;

const MOVIE_CACHE_TTL: Duration = Duration::from_secs(300); // 5 minutes
const TAXONOMY_CACHE_TTL: Duration = Duration::from_secs(3600); // 60 minutes
const TVMAZE_CACHE_TTL: Duration = Duration::from_secs(86400); // 24 hours

#[derive(Debug, Deserialize)]
struct TvMazeShow {
    id: u64,
}

#[derive(Debug, Deserialize)]
struct TvMazeImage {
    medium: Option<String>,
    original: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TvMazeEpisode {
    season: Option<u32>,
    number: Option<u32>,
    name: Option<String>,
    image: Option<TvMazeImage>,
}

/// Strip trailing season indicators such as `"- Phần 6"`, `"(Phần 3)"`, `"- Season 2"`, `"Part 4"`.
pub fn strip_season_suffix(title: &str) -> String {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let lower = trimmed.to_lowercase();
    let markers = [
        " - phần ",
        " (phần ",
        " phần ",
        " - season ",
        " (season ",
        " season ",
        " - part ",
        " (part ",
        " part ",
    ];

    let mut cut_at = trimmed.len();
    for m in markers {
        if let Some(byte_idx) = lower.find(m) {
            if byte_idx > 0 {
                // Verify the marker actually sits at a valid char boundary in original string
                if trimmed.is_char_boundary(byte_idx) && byte_idx < cut_at {
                    cut_at = byte_idx;
                }
            }
        }
    }

    trimmed[..cut_at]
        .trim_end_matches(|c: char| c.is_whitespace() || c == '-' || c == ':' || c == '(')
        .trim()
        .to_string()
}

/// Extract season number from `tmdb_season` or trailing `"Phần N"` / `"Season N"` / `"Part N"`.
pub fn extract_season_number(
    name: &str,
    origin_name: &str,
    tmdb_season: Option<u32>,
) -> Option<u32> {
    if let Some(s) = tmdb_season.filter(|&n| n > 0) {
        return Some(s);
    }
    for source in [name, origin_name] {
        let lower = source.to_lowercase();
        for marker in ["phần ", "season ", "part "] {
            if let Some(idx) = lower.rfind(marker) {
                let rest = &lower[idx + marker.len()..];
                let digits: String = rest
                    .trim_start()
                    .chars()
                    .take_while(|c| c.is_ascii_digit())
                    .collect();
                if let Ok(num) = digits.parse::<u32>() {
                    if num > 0 {
                        return Some(num);
                    }
                }
            }
        }
    }
    None
}

pub struct VsmovClient {
    http: Client,
    cache: TtlCache,
}

impl VsmovClient {
    pub fn new() -> Result<Self, String> {
        let http = Client::builder()
            .timeout(Duration::from_secs(15))
            .connect_timeout(Duration::from_secs(8))
            .pool_max_idle_per_host(8)
            .user_agent("VSMOV-Desktop/0.1 (Windows)")
            .build()
            .map_err(|e| format!("Không thể khởi tạo HTTP client: {e}"))?;

        Ok(Self {
            http,
            cache: TtlCache::new(250),
        })
    }

    pub async fn clear_cache(&self) {
        self.cache.clear().await;
    }

    pub fn http_client(&self) -> &Client {
        &self.http
    }

    pub fn cache(&self) -> &TtlCache {
        &self.cache
    }

    fn build_endpoint_url(
        base_url: &str,
        path: &str,
        query_params: &[(&str, &str)],
    ) -> Result<String, String> {
        let base_clean = base_url.trim_end_matches('/');
        let path_clean = path.trim_start_matches('/');
        let raw = format!("{base_clean}/{path_clean}");
        let mut parsed = Url::parse(&raw).map_err(|e| format!("URL API không hợp lệ: {e}"))?;
        if !query_params.is_empty() {
            let mut pairs = parsed.query_pairs_mut();
            for (k, v) in query_params {
                if !v.is_empty() {
                    pairs.append_pair(k, v);
                }
            }
        }
        Ok(parsed.to_string())
    }

    async fn fetch_cached<T: DeserializeOwned>(
        &self,
        url: &str,
        ttl: Duration,
    ) -> Result<T, String> {
        if let Some(cached) = self.cache.get(url).await {
            if let Ok(parsed) = serde_json::from_value::<T>(cached) {
                return Ok(parsed);
            }
        }

        let resp = self
            .http
            .get(url)
            .header("accept", "application/json")
            .send()
            .await
            .map_err(|e| format!("Lỗi kết nối máy chủ API: {e}"))?;

        let status = resp.status();
        if !status.is_success() {
            return Err(format!("API trả về lỗi HTTP {}", status.as_u16()));
        }

        let value: Value = resp
            .json()
            .await
            .map_err(|e| format!("Dữ liệu JSON từ API không hợp lệ: {e}"))?;

        let parsed: T = serde_json::from_value(value.clone())
            .map_err(|e| format!("Không thể đọc cấu trúc dữ liệu API: {e}"))?;

        self.cache.set(url.to_string(), value, ttl).await;
        Ok(parsed)
    }

    pub async fn fetch_movie_list(
        &self,
        base_url: &str,
        path: &str,
        query_params: &[(&str, &str)],
    ) -> Result<PaginatedMovies, String> {
        let url = Self::build_endpoint_url(base_url, path, query_params)?;
        let raw: RawMovieListResponse = self.fetch_cached(&url, MOVIE_CACHE_TTL).await?;
        Ok(PaginatedMovies::from(raw))
    }

    pub async fn get_home_sections(&self, base_url: &str) -> Result<Vec<HomeSection>, String> {
        let specs = [
            ("latest", "Phim Mới Cập Nhật", "latest", "phim-moi-cap-nhat", "danh-sach/phim-moi-cap-nhat"),
            ("series", "Phim Bộ Đang Hot", "list", "phim-bo", "danh-sach/phim-bo"),
            ("single", "Phim Lẻ Tuyển Chọn", "list", "phim-le", "danh-sach/phim-le"),
            ("subteam", "Subteam Độc Quyền", "list", "subteam", "danh-sach/subteam"),
            ("anime", "Hoạt Hình & Anime", "genre", "hoat-hinh", "the-loai/hoat-hinh"),
            ("action", "Hành Động Gay Cấn", "genre", "hanh-dong", "the-loai/hanh-dong"),
            ("korea", "Phim Hàn Quốc", "country", "han-quoc", "quoc-gia/han-quoc"),
        ];

        let q = [("page", "1"), ("limit", "24")];
        let (r0, r1, r2, r3, r4, r5, r6) = tokio::join!(
            self.fetch_movie_list(base_url, specs[0].4, &[("page", "1")]),
            self.fetch_movie_list(base_url, specs[1].4, &q),
            self.fetch_movie_list(base_url, specs[2].4, &q),
            self.fetch_movie_list(base_url, specs[3].4, &q),
            self.fetch_movie_list(base_url, specs[4].4, &q),
            self.fetch_movie_list(base_url, specs[5].4, &q),
            self.fetch_movie_list(base_url, specs[6].4, &q),
        );

        let results = [r0, r1, r2, r3, r4, r5, r6];
        let mut sections = Vec::new();
        let mut first_err: Option<String> = None;

        for ((id, title, kind, slug, _), res) in specs.into_iter().zip(results.into_iter()) {
            match res {
                Ok(page) if !page.items.is_empty() => sections.push(HomeSection {
                    id: id.to_string(),
                    title: title.to_string(),
                    source_kind: kind.to_string(),
                    source_slug: slug.to_string(),
                    items: page.items,
                }),
                Ok(_) => {}
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
            }
        }

        if sections.is_empty() {
            return Err(first_err.unwrap_or_else(|| "Không tải được dữ liệu phim từ API.".to_string()));
        }

        Ok(sections)
    }

    pub async fn get_movie_detail(&self, base_url: &str, slug: &str) -> Result<MovieDetail, String> {
        let slug_clean = slug.trim().trim_matches('/');
        if slug_clean.is_empty() {
            return Err("Thiếu slug phim.".to_string());
        }
        let url = Self::build_endpoint_url(base_url, &format!("phim/{slug_clean}"), &[])?;
        let raw: RawMovieDetailResponse = self.fetch_cached(&url, MOVIE_CACHE_TTL).await?;
        Ok(MovieDetail::from(raw))
    }

    pub async fn search_movies(
        &self,
        base_url: &str,
        keyword: &str,
        page: u32,
        limit: u32,
    ) -> Result<PaginatedMovies, String> {
        let kw = keyword.trim();
        if kw.is_empty() {
            return Err("Vui lòng nhập từ khóa tìm kiếm.".to_string());
        }
        let page_str = page.max(1).to_string();
        let limit_str = limit.clamp(1, 48).to_string();
        self.fetch_movie_list(
            base_url,
            "tim-kiem",
            &[("keyword", kw), ("page", &page_str), ("limit", &limit_str)],
        )
        .await
    }

    pub async fn browse_movies(
        &self,
        base_url: &str,
        params: BrowseParams,
    ) -> Result<PaginatedMovies, String> {
        let slug = params.slug.as_deref().unwrap_or("").trim();
        let path = match params.kind.as_str() {
            "latest" => "danh-sach/phim-moi-cap-nhat".to_string(),
            "list" => {
                let s = if slug.is_empty() { "subteam" } else { slug };
                format!("danh-sach/{s}")
            }
            "genre" => {
                if slug.is_empty() {
                    return Err("Thiếu slug thể loại.".to_string());
                }
                format!("the-loai/{slug}")
            }
            "country" => {
                if slug.is_empty() {
                    return Err("Thiếu slug quốc gia.".to_string());
                }
                format!("quoc-gia/{slug}")
            }
            "year" => {
                if slug.is_empty() {
                    return Err("Thiếu năm phát hành.".to_string());
                }
                format!("nam/{slug}")
            }
            "code" => {
                if slug.is_empty() {
                    return Err("Thiếu mã code.".to_string());
                }
                format!("code/{slug}")
            }
            other => return Err(format!("Loại danh sách không hỗ trợ: {other}")),
        };

        let page_str = params.page.unwrap_or(1).max(1).to_string();
        let limit_str = params.limit.unwrap_or(24).clamp(1, 48).to_string();
        let year_str = params.year.unwrap_or_default();
        let country_str = params.country.unwrap_or_default();
        let category_str = params.category.unwrap_or_default();
        let type_str = params.movie_type.unwrap_or_default();
        let status_str = params.status.unwrap_or_default();

        let query: Vec<(&str, &str)> = if params.kind == "latest" {
            vec![("page", &page_str)]
        } else {
            vec![
                ("page", &page_str),
                ("limit", &limit_str),
                ("year", &year_str),
                ("country", &country_str),
                ("category", &category_str),
                ("type", &type_str),
                ("status", &status_str),
            ]
        };

        self.fetch_movie_list(base_url, &path, &query).await
    }

    pub async fn fetch_taxonomy(&self, base_url: &str, path: &str) -> Result<Vec<TaxonomyItem>, String> {
        let url = Self::build_endpoint_url(base_url, path, &[])?;
        let raw: RawTaxonomyResponse = self.fetch_cached(&url, TAXONOMY_CACHE_TTL).await?;
        Ok(raw.data.items.into_iter().map(TaxonomyItem::from).collect())
    }

    pub async fn get_taxonomies(&self, base_url: &str) -> Result<TaxonomiesBundle, String> {
        let (genres, countries, years) = tokio::join!(
            self.fetch_taxonomy(base_url, "the-loai"),
            self.fetch_taxonomy(base_url, "quoc-gia"),
            self.fetch_taxonomy(base_url, "nam"),
        );

        Ok(TaxonomiesBundle {
            genres: genres.unwrap_or_default(),
            countries: countries.unwrap_or_default(),
            years: years.unwrap_or_default(),
        })
    }

    pub async fn test_connection(&self, raw_url: &str) -> ApiTestResult {
        let normalized_url = match validate_and_normalize_base_url(raw_url) {
            Ok(u) => u,
            Err(e) => {
                return ApiTestResult {
                    ok: false,
                    normalized_url: raw_url.trim().to_string(),
                    latency_ms: 0,
                    sample_count: 0,
                    error: Some(e),
                };
            }
        };

        let test_url = match Self::build_endpoint_url(
            &normalized_url,
            "danh-sach/phim-moi-cap-nhat",
            &[("page", "1")],
        ) {
            Ok(u) => u,
            Err(e) => {
                return ApiTestResult {
                    ok: false,
                    normalized_url,
                    latency_ms: 0,
                    sample_count: 0,
                    error: Some(e),
                };
            }
        };

        let start = Instant::now();
        let res = self
            .http
            .get(&test_url)
            .timeout(Duration::from_secs(8))
            .header("accept", "application/json")
            .send()
            .await;

        let latency_ms = start.elapsed().as_millis() as u64;

        match res {
            Ok(resp) => {
                if !resp.status().is_success() {
                    return ApiTestResult {
                        ok: false,
                        normalized_url,
                        latency_ms,
                        sample_count: 0,
                        error: Some(format!("HTTP {}", resp.status().as_u16())),
                    };
                }
                match resp.json::<RawMovieListResponse>().await {
                    Ok(parsed) => {
                        let sample_count = parsed.items.len();
                        if sample_count == 0 {
                            ApiTestResult {
                                ok: false,
                                normalized_url,
                                latency_ms,
                                sample_count: 0,
                                error: Some("API phản hồi nhưng không có dữ liệu phim.".to_string()),
                            }
                        } else {
                            ApiTestResult {
                                ok: true,
                                normalized_url,
                                latency_ms,
                                sample_count,
                                error: None,
                            }
                        }
                    }
                    Err(e) => ApiTestResult {
                        ok: false,
                        normalized_url,
                        latency_ms,
                        sample_count: 0,
                        error: Some(format!("JSON không đúng định dạng VSMOV: {e}")),
                    },
                }
            }
            Err(e) => ApiTestResult {
                ok: false,
                normalized_url,
                latency_ms,
                sample_count: 0,
                error: Some(format!("Kết nối thất bại: {e}")),
            },
        }
    }

    pub async fn get_related_seasons(
        &self,
        base_url: &str,
        slug: &str,
    ) -> Result<Vec<SeasonItem>, String> {
        let detail = self.get_movie_detail(base_url, slug).await?;
        let current_season =
            extract_season_number(&detail.name, &detail.origin_name, detail.tmdb_season);

        let mut seasons = vec![SeasonItem {
            slug: detail.slug.clone(),
            name: detail.name.clone(),
            origin_name: detail.origin_name.clone(),
            season_number: current_season,
            year: detail.year,
            poster_url: detail.poster_url.clone(),
            thumb_url: detail.thumb_url.clone(),
            vote_average: detail.vote_average,
        }];

        let base_origin = strip_season_suffix(&detail.origin_name);
        let base_name = strip_season_suffix(&detail.name);
        let search_kw = if !base_origin.is_empty() {
            base_origin.clone()
        } else {
            base_name.clone()
        };

        if search_kw.len() < 2 {
            return Ok(seasons);
        }

        if let Ok(results) = self.search_movies(base_url, &search_kw, 1, 48).await {
            let mut seen = HashSet::new();
            seen.insert(detail.slug.clone());

            let target_tmdb = detail.tmdb_id.as_deref().filter(|s| !s.trim().is_empty());
            let norm_origin = base_origin.to_lowercase();
            let norm_name = base_name.to_lowercase();

            for item in results.items {
                if !seen.insert(item.slug.clone()) {
                    continue;
                }
                let matches = match (target_tmdb, item.tmdb_id.as_deref()) {
                    (Some(tid), Some(item_tid)) if !item_tid.is_empty() => tid == item_tid,
                    _ => {
                        let io = strip_season_suffix(&item.origin_name).to_lowercase();
                        let iname = strip_season_suffix(&item.name).to_lowercase();
                        (!norm_origin.is_empty() && io == norm_origin)
                            || (!norm_name.is_empty() && iname == norm_name)
                    }
                };

                if matches {
                    let snum = extract_season_number(&item.name, &item.origin_name, item.tmdb_season);
                    seasons.push(SeasonItem {
                        slug: item.slug,
                        name: item.name,
                        origin_name: item.origin_name,
                        season_number: snum,
                        year: item.year,
                        poster_url: item.poster_url,
                        thumb_url: item.thumb_url,
                        vote_average: item.vote_average,
                    });
                }
            }
        }

        seasons.sort_by(|a, b| {
            a.season_number
                .unwrap_or(u32::MAX)
                .cmp(&b.season_number.unwrap_or(u32::MAX))
                .then_with(|| a.year.unwrap_or(u32::MAX).cmp(&b.year.unwrap_or(u32::MAX)))
                .then_with(|| a.name.cmp(&b.name))
        });

        Ok(seasons)
    }

    pub async fn get_episode_thumbnails(
        &self,
        imdb_id: Option<&str>,
        origin_name: &str,
        season: Option<u32>,
    ) -> Vec<EpisodeMeta> {
        let mut show_id: Option<u64> = None;

        if let Some(imdb) = imdb_id.map(str::trim).filter(|s| !s.is_empty()) {
            if let Ok(url) = Url::parse_with_params(
                "https://api.tvmaze.com/lookup/shows",
                &[("imdb", imdb)],
            ) {
                if let Ok(show) = self.fetch_cached::<TvMazeShow>(url.as_str(), TVMAZE_CACHE_TTL).await {
                    show_id = Some(show.id);
                }
            }
        }

        if show_id.is_none() {
            let query = strip_season_suffix(origin_name);
            if query.len() >= 2 {
                if let Ok(url) = Url::parse_with_params(
                    "https://api.tvmaze.com/singlesearch/shows",
                    &[("q", query.as_str())],
                ) {
                    if let Ok(show) = self.fetch_cached::<TvMazeShow>(url.as_str(), TVMAZE_CACHE_TTL).await {
                        show_id = Some(show.id);
                    }
                }
            }
        }

        let Some(sid) = show_id else {
            return Vec::new();
        };

        let eps_url = format!("https://api.tvmaze.com/shows/{sid}/episodes");
        let Ok(all_eps) = self
            .fetch_cached::<Vec<TvMazeEpisode>>(&eps_url, TVMAZE_CACHE_TTL)
            .await
        else {
            return Vec::new();
        };

        let target_season = season.unwrap_or(1);
        let has_target = all_eps.iter().any(|e| e.season == Some(target_season));

        all_eps
            .into_iter()
            .filter(|e| !has_target || e.season == Some(target_season))
            .filter_map(|e| {
                let episode_number = e.number?;
                let image_url = e
                    .image
                    .and_then(|img| img.medium.or(img.original))
                    .filter(|s| !s.trim().is_empty());
                Some(EpisodeMeta {
                    episode_number,
                    title: e.name.filter(|s| !s.trim().is_empty()),
                    image_url,
                })
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_and_extracts_season_numbers() {
        assert_eq!(
            strip_season_suffix("Dexter - Season 3"),
            "Dexter"
        );
        assert_eq!(
            strip_season_suffix("Thiên Thần Khát Máu (Phần 3)"),
            "Thiên Thần Khát Máu"
        );
        assert_eq!(
            strip_season_suffix("Cuộc Phiêu Lưu Kì Lạ Của JoJo - Phần 6"),
            "Cuộc Phiêu Lưu Kì Lạ Của JoJo"
        );
        assert_eq!(
            extract_season_number("Thiên Thần Khát Máu - Phần 6", "Dexter - Season 6", Some(6)),
            Some(6)
        );
        assert_eq!(
            extract_season_number("Thiên Thần Khát Máu (Phần 3)", "Dexter", None),
            Some(3)
        );
    }
}
