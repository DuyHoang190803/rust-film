use std::collections::HashSet;
use std::time::{Duration, Instant};

use futures_util::{stream, StreamExt, TryStreamExt};
use reqwest::Client;
use serde::de::DeserializeOwned;
use serde::Deserialize;
use url::Url;

use crate::cache::TtlCache;
use crate::models::{
    ApiTestResult, BrowseParams, EpisodeMeta, HomeSection, MovieDetail, MovieSummary,
    PaginatedMovies, Pagination,
    RawMovieDetailResponse, RawMovieListResponse, RawTaxonomyResponse, SeasonItem,
    TaxonomiesBundle, TaxonomyItem, STEEL_BALL_RUN_IMDB_ID,
};
use crate::storage::validate_and_normalize_base_url;

const MOVIE_CACHE_TTL: Duration = Duration::from_secs(300); // 5 minutes
const TAXONOMY_CACHE_TTL: Duration = Duration::from_secs(3600); // 60 minutes
const TVMAZE_CACHE_TTL: Duration = Duration::from_secs(86400); // 24 hours
pub const VIETNAM_HOME_ID: &str = "vietnam";

fn browse_endpoint(params: &mut BrowseParams) -> Result<(String, Option<String>), String> {
    let slug = params.slug.as_deref().unwrap_or("").trim();
    let path = match params.kind.as_str() {
        "catalog" | "latest" => "danh-sach".into(),
        "list" => match slug {
            "phim-bo" | "phim-le" => {
                let list_type = if slug == "phim-bo" { "series" } else { "single" };
                params.movie_type.get_or_insert_with(|| list_type.into());
                "danh-sach".into()
            }
            "" => "danh-sach/subteam".into(),
            _ => format!("danh-sach/{slug}"),
        },
        "genre" | "country" | "year" if !slug.is_empty() => {
            let filter = match params.kind.as_str() {
                "genre" => &mut params.category,
                "country" => &mut params.country,
                _ => &mut params.year,
            };
            *filter = Some(slug.into());
            "danh-sach".into()
        }
        "code" if !slug.is_empty() => format!("code/{slug}"),
        "genre" | "country" | "year" | "code" => return Err("Thiếu mã bộ lọc.".into()),
        other => return Err(format!("Loại danh sách không hỗ trợ: {other}")),
    };

    let mut extra_category = None;
    match params.movie_type.as_deref() {
        Some("hoathinh") => params.movie_type = Some("animation".into()),
        Some("tvshows") => {
            params.movie_type = None;
            let reality = "truyen-hinh-thuc-te";
            extra_category = params.category.replace(reality.into()).filter(|value| value != reality);
        }
        _ => {}
    }
    Ok((path, extra_category))
}

fn matches_catalog_detail(
    movie: &MovieDetail,
    filters: &BrowseParams,
    extra_category: Option<&str>,
) -> bool {
    let has_category = |slug| movie.categories.iter().any(|item| item.slug == slug);
    let matches_year = filters.year.as_ref().is_none_or(|year| {
        year.parse::<u32>().is_ok_and(|year| movie.year == Some(year))
    });
    let matches_country = filters.country.as_ref().is_none_or(|country| {
        movie.countries.iter().any(|item| &item.slug == country)
    });
    matches_year
        && matches_country
        && filters.category.as_deref().is_none_or(has_category)
        && extra_category.is_none_or(has_category)
        && filters.movie_type.as_ref().is_none_or(|movie_type| movie.movie_type.as_ref() == Some(movie_type))
        && filters.status.as_ref().is_none_or(|status| movie.status.as_ref() == Some(status))
}

fn ranked_vietnamese_movies(mut raw: RawMovieListResponse) -> PaginatedMovies {
    let latest_year = raw.items.iter().filter_map(|item| item.year).max().unwrap_or(0);
    raw.items.sort_by_key(|item| {
        let year = item.year.unwrap_or(0);
        let recent = year >= latest_year.saturating_sub(1);
        let votes = item.tmdb.as_ref().and_then(|tmdb| tmdb.vote_count).unwrap_or(0);
        std::cmp::Reverse((recent, votes, year))
    });
    raw.items.truncate(12);
    PaginatedMovies::from(raw)
}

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

fn episode_metadata(
    episodes: Vec<TvMazeEpisode>,
    season: u32,
    steel_ball_run: bool,
) -> Vec<EpisodeMeta> {
    episodes
        .into_iter()
        .filter_map(|episode| {
            let number = episode.number?;
            let episode_number = if steel_ball_run {
                // VSMOV numbers the first two TVmaze stages together as episodes 1–12.
                match (episode.season, number) {
                    (Some(1), 1) => 1,
                    (Some(2), 1..=11) => number + 1,
                    _ => return None,
                }
            } else if episode.season == Some(season) {
                number
            } else {
                return None;
            };
            let title = episode.name.filter(|name| {
                !name.trim().is_empty()
                    && (!steel_ball_run || !name.eq_ignore_ascii_case(&format!("Episode {number}")))
            });
            let image_url = episode
                .image
                .and_then(|img| img.medium.or(img.original))
                .filter(|url| !url.trim().is_empty());
            Some(EpisodeMeta {
                episode_number,
                title,
                image_url,
            })
        })
        .collect()
}

fn supplement_steel_ball_run_stills(episodes: &mut Vec<EpisodeMeta>) {
    // Episode stills from JoJo's official story guide, plus episode 12 from TheTVDB.
    let stills = [
        (6, "https://jojo-portal.com/wp-content/uploads/2026/10/img_sbr-ep06_01_jo9zk41-380x214.jpg"),
        (7, "https://jojo-portal.com/wp-content/uploads/2026/10/img_sbr-ep07_01_49ncai3hn-380x214.jpg"),
        (8, "https://jojo-portal.com/wp-content/uploads/2026/11/img_sbr-ep08_01_i3nx9wnnz-380x214.jpg"),
        (9, "https://jojo-portal.com/wp-content/uploads/2026/11/img_sbr-ep09_01_km2jdj4nnu-380x214.jpg"),
        (10, "https://jojo-portal.com/wp-content/uploads/2026/11/img_sbr-ep10_01_9qaaqsxr3-380x214.jpg"),
        (11, "https://jojo-portal.com/wp-content/uploads/2026/11/img_sbr-ep11_01_j3nn2d9-380x214.jpg"),
        (12, "https://artworks.thetvdb.com/banners/v4/episode/11872183/screencap/6b12c605bc3de.jpg"),
    ];
    for (episode_number, url) in stills {
        if let Some(episode) = episodes
            .iter_mut()
            .find(|ep| ep.episode_number == episode_number)
        {
            episode.image_url.get_or_insert_with(|| url.to_string());
        } else {
            episodes.push(EpisodeMeta {
                episode_number,
                title: None,
                image_url: Some(url.to_string()),
            });
        }
    }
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
            cache: TtlCache::new(250, 8 * 1024 * 1024),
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
            if let Ok(parsed) = serde_json::from_slice::<T>(&cached) {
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

        let body = resp
            .bytes()
            .await
            .map_err(|e| format!("Dữ liệu JSON từ API không hợp lệ: {e}"))?;

        let parsed: T = serde_json::from_slice(&body)
            .map_err(|e| format!("Không thể đọc cấu trúc dữ liệu API: {e}"))?;

        self.cache.set(url.to_string(), &body, ttl).await;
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

    pub async fn fetch_vietnamese_hot(&self, base_url: &str) -> Result<PaginatedMovies, String> {
        let url = Self::build_endpoint_url(base_url, "danh-sach", &[
            ("country", "viet-nam"), ("status", "completed"), ("limit", "48"),
        ])?;
        let raw = self.fetch_cached(&url, MOVIE_CACHE_TTL).await?;
        Ok(ranked_vietnamese_movies(raw))
    }

    pub async fn get_home_sections(&self, base_url: &str) -> Result<Vec<HomeSection>, String> {
        let specs = [
            ("latest", "Phim Mới Cập Nhật", "latest", "phim-moi-cap-nhat", "danh-sach/phim-moi-cap-nhat"),
            (VIETNAM_HOME_ID, "Phim Việt Đang Hot", "country", "viet-nam", ""),
            ("series", "Phim Bộ Đang Hot", "list", "phim-bo", "danh-sach/phim-bo"),
            ("single", "Phim Lẻ Tuyển Chọn", "list", "phim-le", "danh-sach/phim-le"),
            ("subteam", "Subteam Độc Quyền", "list", "subteam", "danh-sach/subteam"),
            ("anime", "Hoạt Hình & Anime", "genre", "hoat-hinh", "the-loai/hoat-hinh"),
            ("action", "Hành Động Gay Cấn", "genre", "hanh-dong", "the-loai/hanh-dong"),
            ("korea", "Phim Hàn Quốc", "country", "han-quoc", "quoc-gia/han-quoc"),
        ];

        let q = [("page", "1"), ("limit", "24")];
        let (r0, r1, r2, r3, r4, r5, r6, r7) = tokio::join!(
            self.fetch_movie_list(base_url, specs[0].4, &[("page", "1")]),
            self.fetch_vietnamese_hot(base_url),
            self.fetch_movie_list(base_url, specs[2].4, &q),
            self.fetch_movie_list(base_url, specs[3].4, &q),
            self.fetch_movie_list(base_url, specs[4].4, &q),
            self.fetch_movie_list(base_url, specs[5].4, &q),
            self.fetch_movie_list(base_url, specs[6].4, &q),
            self.fetch_movie_list(base_url, specs[7].4, &q),
        );

        let results = [r0, r1, r2, r3, r4, r5, r6, r7];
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
        mut params: BrowseParams,
    ) -> Result<PaginatedMovies, String> {
        for filter in [&mut params.year, &mut params.country, &mut params.category, &mut params.movie_type, &mut params.status] {
            if filter.as_ref().is_some_and(|value| value.trim().is_empty()) {
                *filter = None;
            }
        }
        let (path, extra_category) = browse_endpoint(&mut params)?;
        let page = params.page.unwrap_or(1).max(1);
        let limit = params.limit.unwrap_or(24).clamp(1, 48);
        let filters = [
            ("year", params.year.as_deref().unwrap_or("")),
            ("country", params.country.as_deref().unwrap_or("")),
            ("category", params.category.as_deref().unwrap_or("")),
            ("type", params.movie_type.as_deref().unwrap_or("")),
            ("status", params.status.as_deref().unwrap_or("")),
        ];
        let local_filter = path == "danh-sach/subteam" && filters.iter().any(|(_, value)| !value.is_empty());
        if local_filter || extra_category.is_some() {
            let mut key_filters = filters.to_vec();
            key_filters.push(("extra_category", extra_category.as_deref().unwrap_or("")));
            let key = format!("browse-filtered:{}", Self::build_endpoint_url(base_url, &path, &key_filters)?);
            let cached = self.cache.get(&key).await;
            let items = match cached.as_ref().and_then(|value| serde_json::from_slice::<Vec<MovieSummary>>(value).ok()) {
                Some(items) => items,
                None => {
                    let upstream = if local_filter { &[][..] } else { &filters[..] };
                    let items = self.filter_browse_collection(base_url, &path, upstream, &params, extra_category.as_deref()).await?;
                    if let Ok(bytes) = serde_json::to_vec(&items) {
                        self.cache.set(key, &bytes, MOVIE_CACHE_TTL).await;
                    }
                    items
                }
            };
            let total_items = items.len() as u32;
            return Ok(PaginatedMovies {
                items: items.into_iter().skip(((page - 1) as usize).saturating_mul(limit as usize)).take(limit as usize).collect(),
                pagination: Pagination { total_items, per_page: limit, current_page: page, total_pages: total_items.div_ceil(limit).max(1) },
            });
        }

        let page_str = page.to_string();
        let limit_str = limit.to_string();
        let mut query = vec![("page", page_str.as_str()), ("limit", limit_str.as_str())];
        query.extend(filters);
        self.fetch_movie_list(base_url, &path, &query).await
    }

    // Subteam ignores query filters, and the catalog accepts only one category at a time.
    async fn filter_browse_collection(
        &self,
        base_url: &str,
        path: &str,
        upstream: &[(&str, &str)],
        filters: &BrowseParams,
        extra_category: Option<&str>,
    ) -> Result<Vec<MovieSummary>, String> {
        let fetch_page = |page: u32| async move {
            let page = page.to_string();
            let mut query = vec![("page", page.as_str()), ("limit", "48")];
            query.extend_from_slice(upstream);
            self.fetch_movie_list(base_url, path, &query).await
        };
        let first = fetch_page(1).await?;
        let total_pages = first.pagination.total_pages;
        let mut items = first.items;
        let rest = stream::iter((2..=total_pages).map(fetch_page))
            .buffered(4)
            .try_collect::<Vec<_>>()
            .await?;
        items.extend(rest.into_iter().flat_map(|page| page.items));
        let mut seen = HashSet::new();
        items.retain(|item| seen.insert(item.slug.clone()));
        let matches = stream::iter(items.into_iter().map(|item| async move {
            let detail = self.get_movie_detail(base_url, &item.slug).await?;
            Ok::<_, String>(matches_catalog_detail(&detail, filters, extra_category).then_some(item))
        }))
        .buffered(6)
        .try_collect::<Vec<_>>()
        .await?;
        Ok(matches.into_iter().flatten().collect())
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
        let imdb_id = imdb_id.map(str::trim).filter(|s| !s.is_empty());
        let steel_ball_run = imdb_id == Some(STEEL_BALL_RUN_IMDB_ID);
        let mut show_id: Option<u64> = None;

        if let Some(imdb) = imdb_id {
            if let Ok(url) = Url::parse_with_params(
                "https://api.tvmaze.com/lookup/shows",
                &[("imdb", imdb)],
            ) {
                if let Ok(show) = self.fetch_cached::<TvMazeShow>(url.as_str(), TVMAZE_CACHE_TTL).await {
                    show_id = Some(show.id);
                }
            }
        }

        if show_id.is_none() && !steel_ball_run {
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

        let mut episodes = if let Some(sid) = show_id {
            let eps_url = format!("https://api.tvmaze.com/shows/{sid}/episodes");
            let all_eps = self
                .fetch_cached(&eps_url, TVMAZE_CACHE_TTL)
                .await
                .unwrap_or_default();
            episode_metadata(all_eps, season.unwrap_or(1), steel_ball_run)
        } else {
            Vec::new()
        };
        if steel_ball_run {
            supplement_steel_ball_run_stills(&mut episodes);
        }
        episodes
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browse_uses_catalog_with_all_selected_filters() {
        let mut params = BrowseParams {
            kind: "list".into(),
            slug: Some("phim-bo".into()),
            country: Some("an-do".into()),
            category: Some("kinh-di".into()),
            year: Some("2026".into()),
            status: Some("completed".into()),
            ..BrowseParams::default()
        };
        assert_eq!(browse_endpoint(&mut params).unwrap(), ("danh-sach".into(), None));
        assert_eq!(params.movie_type.as_deref(), Some("series"));
        assert_eq!(params.country.as_deref(), Some("an-do"));
        assert_eq!(params.category.as_deref(), Some("kinh-di"));
        assert_eq!(params.year.as_deref(), Some("2026"));
        assert_eq!(params.status.as_deref(), Some("completed"));

        params.kind = "country".into();
        params.slug = Some("viet-nam".into());
        params.movie_type = Some("tvshows".into());
        assert_eq!(browse_endpoint(&mut params).unwrap(), ("danh-sach".into(), Some("kinh-di".into())));
        assert_eq!(params.country.as_deref(), Some("viet-nam"));
        assert_eq!(params.category.as_deref(), Some("truyen-hinh-thuc-te"));
        assert!(params.movie_type.is_none());
    }

    #[test]
    fn vietnamese_row_prioritizes_recent_movies_then_votes() {
        let raw = serde_json::from_str(r#"{"items":[
            {"slug":"older","year":2022,"tmdb":{"vote_count":200}},
            {"slug":"newest","year":2026,"tmdb":{"vote_count":"5"}},
            {"slug":"popular-recent","year":2025,"tmdb":{"vote_count":30}}
        ]}"#).unwrap();
        let ranked = ranked_vietnamese_movies(raw);
        let slugs: Vec<_> = ranked.items.iter().map(|item| item.slug.as_str()).collect();
        assert_eq!(slugs, ["popular-recent", "newest", "older"]);
    }

    #[test]
    fn episode_metadata_uses_matching_season_or_steel_ball_run_stage() {
        let stone_ocean = r#"[{"season":5,"number":1,"name":"Stone Ocean"}]"#;
        assert!(episode_metadata(serde_json::from_str(stone_ocean).unwrap(), 6, false).is_empty());
        let matching = episode_metadata(serde_json::from_str(stone_ocean).unwrap(), 5, false);
        assert_eq!(matching[0].title.as_deref(), Some("Stone Ocean"));

        let stages = serde_json::from_str(
            r#"[
            {"season":1,"number":1,"name":"STEEL BALL RUN"},
            {"season":2,"number":1,"name":"The Sheriff's Request to Mountain Tim"},
            {"season":2,"number":5,"name":"Gyro Zeppeli's Destiny","image":{"medium":"https://example.com/gyro.jpg"}},
            {"season":2,"number":11,"name":"Episode 11"},
            {"season":3,"number":1,"name":"TBA"}
        ]"#,
        )
        .unwrap();
        let mapped = episode_metadata(stages, 6, true);
        assert_eq!(
            mapped.iter().map(|ep| ep.episode_number).collect::<Vec<_>>(),
            [1, 2, 6, 12]
        );
        assert_eq!(mapped[2].title.as_deref(), Some("Gyro Zeppeli's Destiny"));
        assert_eq!(
            mapped[2].image_url.as_deref(),
            Some("https://example.com/gyro.jpg")
        );
        assert!(mapped[3].title.is_none());
    }

    #[test]
    fn steel_ball_run_stills_fill_missing_images_and_episodes() {
        let mut episodes = vec![
            EpisodeMeta {
                episode_number: 6,
                title: Some("Gyro Zeppeli's Destiny".into()),
                image_url: None,
            },
            EpisodeMeta {
                episode_number: 7,
                title: None,
                image_url: Some("https://example.com/ep7.jpg".into()),
            },
        ];
        supplement_steel_ball_run_stills(&mut episodes);
        assert_eq!(episodes[0].title.as_deref(), Some("Gyro Zeppeli's Destiny"));
        assert!(episodes[0].image_url.as_deref().unwrap().contains("ep06"));
        assert_eq!(
            episodes[1].image_url.as_deref(),
            Some("https://example.com/ep7.jpg")
        );
        assert_eq!(episodes.len(), 7);
        assert_eq!(episodes[6].episode_number, 12);
        assert!(episodes[6].image_url.as_deref().unwrap().contains("11872183"));
    }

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
