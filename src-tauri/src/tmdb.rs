use std::collections::HashSet;
use std::time::{Duration, Instant};

use reqwest::RequestBuilder;
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::Value;
use url::Url;

use crate::api::VsmovClient;
use crate::imdb::ImdbRatingsStore;
use crate::models::{
    MovieSummary, TmdbChartItem, TmdbChartPage, TmdbChartParams, TmdbGenre, TmdbResolveResult,
    TmdbTestResult,
};

const TMDB_BASE_URL: &str = "https://api.themoviedb.org/3";
const TMDB_IMAGE_POSTER: &str = "https://image.tmdb.org/t/p/w500";
const TMDB_IMAGE_BACKDROP: &str = "https://image.tmdb.org/t/p/w1280";

const TMDB_CHART_TTL: Duration = Duration::from_secs(600); // 10 minutes
const TMDB_LONG_TTL: Duration = Duration::from_secs(86400); // 24 hours

#[derive(Debug, Deserialize)]
struct TmdbGenresEnvelope {
    #[serde(default)]
    genres: Vec<TmdbGenre>,
}

#[derive(Debug, Deserialize)]
struct TmdbExternalIds {
    imdb_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TmdbListEnvelope {
    #[serde(default)]
    page: u32,
    #[serde(default)]
    total_pages: u32,
    #[serde(default)]
    total_results: u32,
    #[serde(default)]
    results: Vec<TmdbRawEntry>,
}

#[derive(Debug, Deserialize)]
struct TmdbRawEntry {
    id: u64,
    media_type: Option<String>,
    title: Option<String>,
    name: Option<String>,
    original_title: Option<String>,
    original_name: Option<String>,
    #[serde(default)]
    overview: String,
    poster_path: Option<String>,
    backdrop_path: Option<String>,
    release_date: Option<String>,
    first_air_date: Option<String>,
    vote_average: Option<f32>,
    #[serde(default)]
    vote_count: u64,
    #[serde(default)]
    genre_ids: Vec<u32>,
}

fn is_bearer_token(key: &str) -> bool {
    key.contains('.') || key.len() > 40
}

fn require_key(raw_key: &str) -> Result<String, String> {
    let clean = raw_key.trim();
    if clean.is_empty() {
        return Err(
            "Chưa cấu hình TMDB API Key. Vui lòng nhập API Key miễn phí để mở khóa Bảng xếp hạng."
                .to_string(),
        );
    }
    Ok(clean.to_string())
}

fn apply_tmdb_auth(
    http: &reqwest::Client,
    path: &str,
    params: &[(&str, &str)],
    key: &str,
) -> Result<(RequestBuilder, String), String> {
    let raw = format!("{TMDB_BASE_URL}/{}", path.trim_start_matches('/'));
    let mut url = Url::parse(&raw).map_err(|e| format!("URL TMDB không hợp lệ: {e}"))?;

    let mut cache_parts = Vec::with_capacity(params.len() + 1);
    cache_parts.push(path.trim_start_matches('/').to_string());

    {
        let mut pairs = url.query_pairs_mut();
        for (k, v) in params {
            if !v.is_empty() {
                pairs.append_pair(k, v);
                cache_parts.push(format!("{k}={v}"));
            }
        }
        if !is_bearer_token(key) {
            pairs.append_pair("api_key", key);
        }
    }

    let mut req = http.get(url.as_str()).timeout(Duration::from_secs(12));
    if is_bearer_token(key) {
        req = req.bearer_auth(key);
    }

    Ok((req, format!("tmdb:{}", cache_parts.join("&"))))
}

async fn tmdb_get_cached<T: DeserializeOwned>(
    client: &VsmovClient,
    api_key: &str,
    path: &str,
    params: &[(&str, &str)],
    ttl: Duration,
) -> Result<T, String> {
    let key = require_key(api_key)?;
    let (req, cache_key) = apply_tmdb_auth(client.http_client(), path, params, &key)?;

    if let Some(cached) = client.cache().get(&cache_key).await {
        if let Ok(parsed) = serde_json::from_value::<T>(cached) {
            return Ok(parsed);
        }
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Lỗi kết nối TMDB: {e}"))?;

    let status = resp.status();
    if status.as_u16() == 401 || status.as_u16() == 403 {
        return Err("TMDB API Key không hợp lệ hoặc đã hết hạn (HTTP 401).".to_string());
    }
    if !status.is_success() {
        return Err(format!("TMDB phản hồi lỗi HTTP {status}."));
    }

    let value: Value = resp
        .json()
        .await
        .map_err(|e| format!("Lỗi đọc JSON từ TMDB: {e}"))?;

    let parsed: T =
        serde_json::from_value(value.clone()).map_err(|e| format!("Lỗi phân tích TMDB JSON: {e}"))?;

    client.cache().set(cache_key, value, ttl).await;
    Ok(parsed)
}

pub async fn test_key(client: &VsmovClient, raw_key: &str) -> TmdbTestResult {
    let key = match require_key(raw_key) {
        Ok(k) => k,
        Err(e) => {
            return TmdbTestResult {
                ok: false,
                latency_ms: 0,
                error: Some(e),
            }
        }
    };

    let start = Instant::now();
    let req = match apply_tmdb_auth(client.http_client(), "configuration", &[], &key) {
        Ok((r, _)) => r,
        Err(e) => {
            return TmdbTestResult {
                ok: false,
                latency_ms: 0,
                error: Some(e),
            }
        }
    };

    match req.send().await {
        Ok(resp) => {
            let latency_ms = start.elapsed().as_millis() as u64;
            if resp.status().is_success() {
                TmdbTestResult {
                    ok: true,
                    latency_ms,
                    error: None,
                }
            } else {
                TmdbTestResult {
                    ok: false,
                    latency_ms,
                    error: Some(format!(
                        "TMDB API Key bị từ chối (HTTP {}). Vui lòng kiểm tra lại.",
                        resp.status()
                    )),
                }
            }
        }
        Err(e) => TmdbTestResult {
            ok: false,
            latency_ms: start.elapsed().as_millis() as u64,
            error: Some(format!("Không kết nối được TMDB: {e}")),
        },
    }
}

pub async fn get_genres(
    client: &VsmovClient,
    api_key: &str,
    media_type: &str,
    lang: &str,
) -> Result<Vec<TmdbGenre>, String> {
    let kind = if media_type == "tv" { "tv" } else { "movie" };
    let path = format!("genre/{kind}/list");
    let env: TmdbGenresEnvelope =
        tmdb_get_cached(client, api_key, &path, &[("language", lang)], TMDB_LONG_TTL).await?;
    Ok(env.genres)
}

pub async fn get_external_imdb_id(
    client: &VsmovClient,
    api_key: &str,
    media_type: &str,
    tmdb_id: u64,
) -> Result<Option<String>, String> {
    let kind = if media_type == "tv" { "tv" } else { "movie" };
    let path = format!("{kind}/{tmdb_id}/external_ids");
    let ids: TmdbExternalIds = tmdb_get_cached(client, api_key, &path, &[], TMDB_LONG_TTL).await?;
    Ok(ids.imdb_id.filter(|s| !s.trim().is_empty()))
}

fn parse_year(date_str: &Option<String>) -> Option<u32> {
    date_str
        .as_deref()
        .and_then(|s| s.get(0..4))
        .and_then(|y| y.parse::<u32>().ok())
}

fn tmdb_image(path: &Option<String>, prefix: &str) -> Option<String> {
    path.as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("{prefix}{s}"))
}

fn resolve_media_type(chart: &str, entry_media_type: Option<&str>) -> String {
    if let Some(mt) = entry_media_type {
        if mt == "movie" || mt == "tv" {
            return mt.to_string();
        }
    }
    if chart.contains("tv") {
        "tv".to_string()
    } else {
        "movie".to_string()
    }
}

fn map_sort_param(sort_by: Option<&str>, is_tv: bool, default_sort: &str) -> &'static str {
    match sort_by {
        Some("rating_desc") => "vote_average.desc",
        Some("votes_desc") => "vote_count.desc",
        Some("popularity_desc") => "popularity.desc",
        Some("year_desc") => {
            if is_tv {
                "first_air_date.desc"
            } else {
                "primary_release_date.desc"
            }
        }
        _ => match default_sort {
            "popularity.desc" => "popularity.desc",
            _ => "vote_average.desc",
        },
    }
}

pub async fn get_chart(
    client: &VsmovClient,
    imdb_store: &ImdbRatingsStore,
    api_key: &str,
    params: TmdbChartParams,
    lang: &str,
) -> Result<TmdbChartPage, String> {
    let page = params.page.unwrap_or(1).max(1);
    let page_str = page.to_string();
    let genre_str = params.genre_id.map(|g| g.to_string()).unwrap_or_default();
    let year_str = params.year.map(|y| y.to_string()).unwrap_or_default();
    let min_rating_str = params
        .min_rating
        .filter(|&r| r > 0.0)
        .map(|r| format!("{r:.1}"))
        .unwrap_or_default();
    let query_trimmed = params.query.as_deref().unwrap_or("").trim().to_string();

    let is_tv = params.chart == "top_tv" || params.chart == "popular_tv";
    let is_trending = params.chart == "trending_all";
    let has_discover_filters = params.genre_id.is_some()
        || params.year.is_some()
        || params.min_rating.map(|r| r > 0.0).unwrap_or(false)
        || params
            .sort_by
            .as_deref()
            .is_some_and(|s| s != "rank" && !s.is_empty());

    let env: TmdbListEnvelope = if !query_trimmed.is_empty() {
        let search_path = if is_trending {
            "search/multi"
        } else if is_tv {
            "search/tv"
        } else {
            "search/movie"
        };
        let mut q_params = vec![
            ("language", lang),
            ("page", page_str.as_str()),
            ("query", query_trimmed.as_str()),
        ];
        if !year_str.is_empty() && !is_trending {
            q_params.push((
                if is_tv {
                    "first_air_date_year"
                } else {
                    "primary_release_year"
                },
                year_str.as_str(),
            ));
        }
        tmdb_get_cached(client, api_key, search_path, &q_params, TMDB_CHART_TTL).await?
    } else if is_trending {
        tmdb_get_cached(
            client,
            api_key,
            "trending/all/week",
            &[("language", lang), ("page", page_str.as_str())],
            TMDB_CHART_TTL,
        )
        .await?
    } else if !has_discover_filters {
        let preset_path = match params.chart.as_str() {
            "popular_movies" => "movie/popular",
            "top_tv" => "tv/top_rated",
            "popular_tv" => "tv/popular",
            _ => "movie/top_rated",
        };
        tmdb_get_cached(
            client,
            api_key,
            preset_path,
            &[("language", lang), ("page", page_str.as_str())],
            TMDB_CHART_TTL,
        )
        .await?
    } else {
        let discover_path = if is_tv { "discover/tv" } else { "discover/movie" };
        let default_sort = if params.chart.starts_with("popular_") {
            "popularity.desc"
        } else {
            "vote_average.desc"
        };
        let sort_val = map_sort_param(params.sort_by.as_deref(), is_tv, default_sort);
        let min_votes = if params.chart.starts_with("top_") {
            if is_tv {
                "250"
            } else {
                "500"
            }
        } else {
            "50"
        };

        let mut d_params = vec![
            ("language", lang),
            ("page", page_str.as_str()),
            ("sort_by", sort_val),
            ("vote_count.gte", min_votes),
        ];
        if !genre_str.is_empty() {
            d_params.push(("with_genres", genre_str.as_str()));
        }
        if !year_str.is_empty() {
            d_params.push((
                if is_tv {
                    "first_air_date_year"
                } else {
                    "primary_release_year"
                },
                year_str.as_str(),
            ));
        }
        if !min_rating_str.is_empty() {
            d_params.push(("vote_average.gte", min_rating_str.as_str()));
        }
        tmdb_get_cached(client, api_key, discover_path, &d_params, TMDB_CHART_TTL).await?
    };

    let mut filtered_entries: Vec<TmdbRawEntry> = env
        .results
        .into_iter()
        .filter(|e| {
            if let Some(ref mt) = e.media_type {
                if mt != "movie" && mt != "tv" {
                    return false;
                }
            }
            if (!query_trimmed.is_empty() || is_trending) && (has_discover_filters) {
                if let Some(gid) = params.genre_id {
                    if !e.genre_ids.contains(&gid) {
                        return false;
                    }
                }
                if let Some(yr) = params.year {
                    let item_yr = parse_year(&e.release_date).or_else(|| parse_year(&e.first_air_date));
                    if item_yr != Some(yr) {
                        return false;
                    }
                }
                if let Some(min_r) = params.min_rating {
                    if min_r > 0.0 && e.vote_average.unwrap_or(0.0) < min_r {
                        return false;
                    }
                }
            }
            true
        })
        .collect();

    if !query_trimmed.is_empty() || is_trending {
        match params.sort_by.as_deref() {
            Some("rating_desc") => filtered_entries.sort_by(|a, b| {
                b.vote_average
                    .unwrap_or(0.0)
                    .total_cmp(&a.vote_average.unwrap_or(0.0))
            }),
            Some("votes_desc") => filtered_entries.sort_by(|a, b| b.vote_count.cmp(&a.vote_count)),
            Some("year_desc") => filtered_entries.sort_by(|a, b| {
                let ya = parse_year(&a.release_date)
                    .or_else(|| parse_year(&a.first_air_date))
                    .unwrap_or(0);
                let yb = parse_year(&b.release_date)
                    .or_else(|| parse_year(&b.first_air_date))
                    .unwrap_or(0);
                yb.cmp(&ya)
            }),
            _ => {}
        }
    }

    // Best-effort lazy load of official IMDb ratings TSV index
    let _ = imdb_store.ensure_loaded(client.http_client()).await;

    let mut base_items = Vec::with_capacity(filtered_entries.len());
    for (idx, entry) in filtered_entries.into_iter().enumerate() {
        let rank = (page - 1) * 20 + (idx as u32) + 1;
        let media_type = resolve_media_type(&params.chart, entry.media_type.as_deref());
        let title = entry
            .title
            .clone()
            .or_else(|| entry.name.clone())
            .unwrap_or_else(|| "Chưa rõ tên".to_string());
        let original_title = entry
            .original_title
            .clone()
            .or_else(|| entry.original_name.clone())
            .unwrap_or_else(|| title.clone());
        let release_date = entry.release_date.or(entry.first_air_date);
        let year = parse_year(&release_date);

        base_items.push(TmdbChartItem {
            rank,
            tmdb_id: entry.id,
            media_type,
            title,
            original_title,
            overview: entry.overview,
            poster_url: tmdb_image(&entry.poster_path, TMDB_IMAGE_POSTER),
            backdrop_url: tmdb_image(&entry.backdrop_path, TMDB_IMAGE_BACKDROP),
            year,
            release_date,
            tmdb_rating: entry.vote_average.filter(|&v| v > 0.0),
            tmdb_votes: entry.vote_count,
            imdb_id: None,
            imdb_rating: None,
            imdb_votes: None,
            genre_ids: entry.genre_ids,
        });
    }

    // Enrich current page concurrently with official IMDb ID + dataset score (24h cached)
    let ext_futures: Vec<_> = base_items
        .iter()
        .map(|item| {
            let mt = item.media_type.clone();
            let tid = item.tmdb_id;
            async move {
                get_external_imdb_id(client, api_key, &mt, tid)
                    .await
                    .ok()
                    .flatten()
            }
        })
        .collect();

    let imdb_ids = futures_join_all(ext_futures).await;
    for (item, maybe_imdb) in base_items.iter_mut().zip(imdb_ids.into_iter()) {
        if let Some(tt) = maybe_imdb {
            if let Some(info) = imdb_store.lookup_if_loaded(&tt) {
                item.imdb_rating = Some(info.rating);
                item.imdb_votes = Some(info.votes);
            }
            item.imdb_id = Some(tt);
        }
    }

    Ok(TmdbChartPage {
        chart: params.chart,
        page: if env.page > 0 { env.page } else { page },
        total_pages: env.total_pages.min(500),
        total_results: env.total_results,
        items: base_items,
    })
}

/// Runs borrowed futures concurrently in batches of 5 using `tokio::join!`.
async fn futures_join_all<F, T>(futs: Vec<F>) -> Vec<Option<T>>
where
    F: std::future::Future<Output = Option<T>>,
{
    let expected_len = futs.len();
    let mut results = Vec::with_capacity(expected_len);
    let mut iter = futs.into_iter();

    async fn opt_fut<F, T>(f: Option<F>) -> Option<T>
    where
        F: std::future::Future<Output = Option<T>>,
    {
        match f {
            Some(fut) => fut.await,
            None => None,
        }
    }

    loop {
        let a = iter.next();
        let b = iter.next();
        let c = iter.next();
        let d = iter.next();
        let e = iter.next();
        if a.is_none() {
            break;
        }
        let (ra, rb, rc, rd, re) = tokio::join!(
            opt_fut(a),
            opt_fut(b),
            opt_fut(c),
            opt_fut(d),
            opt_fut(e),
        );
        results.push(ra);
        results.push(rb);
        results.push(rc);
        results.push(rd);
        results.push(re);
    }

    results.truncate(expected_len);
    results
}

fn normalize_title_for_match(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub async fn resolve_to_vsmov(
    client: &VsmovClient,
    base_url: &str,
    api_key: &str,
    tmdb_id: u64,
    media_type: &str,
    title: &str,
    original_title: &str,
    imdb_id_hint: Option<&str>,
) -> Result<TmdbResolveResult, String> {
    let imdb_id = if let Some(hint) = imdb_id_hint.map(str::trim).filter(|s| !s.is_empty()) {
        Some(hint.to_string())
    } else if !api_key.trim().is_empty() {
        get_external_imdb_id(client, api_key, media_type, tmdb_id)
            .await
            .ok()
            .flatten()
    } else {
        None
    };

    let mut seen_slugs = HashSet::new();
    let mut candidates: Vec<MovieSummary> = Vec::new();

    let mut queries = Vec::new();
    let orig_trim = original_title.trim();
    let title_trim = title.trim();
    if !orig_trim.is_empty() {
        queries.push(orig_trim.to_string());
    }
    if !title_trim.is_empty() && !title_trim.eq_ignore_ascii_case(orig_trim) {
        queries.push(title_trim.to_string());
    }

    for q in queries {
        if let Ok(res) = client.search_movies(base_url, &q, 1, 12).await {
            for item in res.items {
                if seen_slugs.insert(item.slug.clone()) {
                    candidates.push(item);
                }
            }
        }
    }

    let tmdb_id_str = tmdb_id.to_string();
    let norm_orig = normalize_title_for_match(orig_trim);
    let norm_title = normalize_title_for_match(title_trim);

    // 1. Match by exact tmdb.id (+ prefer same media_type)
    let tmdb_match = candidates
        .iter()
        .filter(|c| c.tmdb_id.as_deref() == Some(tmdb_id_str.as_str()))
        .max_by_key(|c| {
            let type_score = if c.tmdb_type.as_deref() == Some(media_type) {
                2
            } else {
                1
            };
            let ep_bonus = if c.tmdb_season == Some(1) { 1 } else { 0 };
            type_score + ep_bonus
        });

    if let Some(m) = tmdb_match {
        return Ok(TmdbResolveResult {
            found: true,
            slug: Some(m.slug.clone()),
            name: Some(m.name.clone()),
            origin_name: Some(m.origin_name.clone()),
            matched_by: Some("tmdb_id".to_string()),
            candidates: candidates.into_iter().take(8).collect(),
        });
    }

    // 2. Match by exact imdb.id
    if let Some(ref target_imdb) = imdb_id {
        if let Some(m) = candidates
            .iter()
            .find(|c| c.imdb_id.as_deref() == Some(target_imdb.as_str()))
        {
            return Ok(TmdbResolveResult {
                found: true,
                slug: Some(m.slug.clone()),
                name: Some(m.name.clone()),
                origin_name: Some(m.origin_name.clone()),
                matched_by: Some("imdb_id".to_string()),
                candidates: candidates.into_iter().take(8).collect(),
            });
        }
    }

    // 3. Match by normalized exact title / origin_name
    if let Some(m) = candidates.iter().find(|c| {
        let co = normalize_title_for_match(&c.origin_name);
        let cn = normalize_title_for_match(&c.name);
        (!norm_orig.is_empty() && (co == norm_orig || cn == norm_orig))
            || (!norm_title.is_empty() && (co == norm_title || cn == norm_title))
    }) {
        return Ok(TmdbResolveResult {
            found: true,
            slug: Some(m.slug.clone()),
            name: Some(m.name.clone()),
            origin_name: Some(m.origin_name.clone()),
            matched_by: Some("title".to_string()),
            candidates: candidates.into_iter().take(8).collect(),
        });
    }

    Ok(TmdbResolveResult {
        found: false,
        slug: None,
        name: None,
        origin_name: None,
        matched_by: None,
        candidates: candidates.into_iter().take(8).collect(),
    })
}
