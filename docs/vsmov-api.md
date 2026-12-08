# VSMOV Public API Documentation

Specification of the VSMOV REST API used by the desktop app, including live-verified JSON schemas and deserialization quirks.

- **Default Base URL:** `https://vsmov.com/api` *(configurable by the user in Settings; never hardcode)*
- **Protocol:** HTTPS (`GET` only)
- **Format:** `application/json` (UTF-8)
- **Authentication:** None (public endpoints)

---

## 1. Endpoints Overview (All 13 Endpoints)

| Group | Method | Path | Required Params | Optional Query Params | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Home** | `GET` | `/danh-sach/phim-moi-cap-nhat` | — | `page` (default `1`) | Latest updated movies |
| **Catalog filters** | `GET` | `/danh-sach` | — | `page`, `limit` (default `24`), `year`, `country`, `category`, `type`, `status` | Applies combined filters and returns their pagination |
| **Named list** | `GET` | `/danh-sach/{slug}` | `slug` (path) | `page` | `phim-bo`, `phim-le`, and `subteam` ignore secondary filters. `hoat-hinh` returns 404. |
| **Search** | `GET` | `/tim-kiem` | `keyword` (query) | `page`, `limit` | Keyword movie search |
| **Genres** | `GET` | `/the-loai` | — | — | List all genres |
| **Genre list** | `GET` | `/the-loai/{slug}` | `slug` (path) | `page`, `limit` | Use `/the-loai/hoat-hinh` for Animation |
| **Countries** | `GET` | `/quoc-gia` | — | — | List all countries |
| **Country list** | `GET` | `/quoc-gia/{slug}` | `slug` (path) | `page`, `limit` | e.g., `viet-nam`, `han-quoc`, `nhat-ban` |
| **Years** | `GET` | `/nam` | — | — | List all release years |
| **Year list** | `GET` | `/nam/{year}` | `year` (path) | `page`, `limit` | e.g., `2025`, `2024` |
| **Codes (Showtimes)** | `GET` | `/code` | — | — | **Heavy (~465KB)** — fetch on demand only |
| **Code Filter** | `GET` | `/code/{code}` | `code` (path) | `page`, `limit`, `year`, `country`, `category`, `type`, `status` | e.g., `netflix-2024` |
| **Movie Detail** | `GET` | `/phim/{slug}` | `slug` (path) | — | Full movie metadata + `episodes[]` |
| **Actors** | `GET` | `/dien-vien` | — | — | **Very heavy (multi-MB)** — fetch on demand only |

### Shared Enum Values
- `type`: `single` | `series` | `animation`. Use `category=truyen-hinh-thuc-te` for reality TV. The broader animation category is `hoat-hinh`.
- `status`: `trailer` | `ongoing` | `completed`

---

## 2. Live-Verified JSON Schemas

> **Important:** Live responses differ from the simplified examples shown on `vsmov.com/api-document`. There are **3 distinct JSON envelopes**.

### Envelope A — Movie Lists & Filters
Applies to: `/danh-sach`, `/danh-sach/phim-moi-cap-nhat`, `/danh-sach/{slug}`, `/tim-kiem`, `/the-loai/{slug}`, `/quoc-gia/{slug}`, `/nam/{year}`, `/code/{code}`.

```json
{
  "status": true,
  "items": [
    {
      "_id": 53987,
      "name": "Quý Nữ",
      "origin_name": "The Glory",
      "slug": "quy-nu",
      "poster_url": "https://vsmov.com/storage/images/nn7y8RgR4JKDicWWerlbBz1dfTD.jpg",
      "thumb_url": "https://vsmov.com/storage/images/qo0EO1n9mnI4pzsBHz8skZly81K.jpg",
      "year": 2025,
      "modified": {
        "time": "2026-12-03T13:04:10+07:00"
      },
      "tmdb": {
        "type": "tv",
        "id": "257782",
        "season": null,
        "vote_average": "6.8",
        "vote_count": 16
      },
      "imdb": {
        "id": "tt31869080"
      }
    }
  ],
  "pathImage": "https://nguon.vsphim.com/storage/images/",
  "pagination": {
    "totalItems": 2814,
    "totalItemsPerPage": "1",
    "currentPage": 1,
    "totalPages": 2814
  }
}
```
*Note: `/tim-kiem` may omit `pagination` or `pathImage` on some queries; treat `pagination` as optional.*

### Envelope B — Movie Detail (`/phim/{slug}`)

```json
{
  "status": true,
  "msg": "",
  "movie": {
    "_id": 53987,
    "name": "Quý Nữ",
    "origin_name": "The Glory",
    "slug": "quy-nu",
    "content": "Mô tả nội dung phim...",
    "type": "series",
    "status": "completed",
    "poster_url": "https://vsmov.com/storage/images/nn7y8RgR4JKDicWWerlbBz1dfTD.jpg",
    "thumb_url": "https://vsmov.com/storage/images/qo0EO1n9mnI4pzsBHz8skZly81K.jpg",
    "trailer_url": null,
    "time": "45 phút",
    "episode_current": "Hoàn Tất (30/30)",
    "episode_total": "30",
    "quality": "HD",
    "lang": "Vietsub + Thuyết Minh + Lồng tiếng",
    "notify": null,
    "showtimes": null,
    "year": 2025,
    "keywords": ["period drama"],
    "view": 59,
    "chieurap": false,
    "sub_docquyen": false,
    "actor": ["Chen Duling", "Xin Yunlai"],
    "director": ["Yang Long"],
    "category": [
      { "id": 15, "name": "Chính Kịch", "slug": "chinh-kich" }
    ],
    "country": [
      { "id": 13, "name": "Trung Quốc", "slug": "trung-quoc" }
    ],
    "tmdb": {
      "type": "tv",
      "id": "257782",
      "season": null,
      "vote_average": "6.8",
      "vote_count": 16
    },
    "imdb": {
      "id": "tt31869080"
    },
    "created": { "time": "2026-10-24T12:23:24+07:00" },
    "modified": { "time": "2026-12-03T13:04:10+07:00" }
  },
  "episodes": [
    {
      "server_name": "Vietsub\r\n                        #1",
      "server_data": [
        {
          "name": "1",
          "slug": "tap-1",
          "filename": "1",
          "link_embed": "https://v9.streamvsmov.com/video/d609937a-ade2-45bf-9e0b-0dd1f68c6ce3"
        }
      ]
    }
  ]
}
```

### Envelope C — Taxonomies (`/the-loai`, `/quoc-gia`, `/nam`, `/code`, `/dien-vien`)

```json
{
  "status": "success",
  "message": "",
  "data": {
    "items": [
      { "_id": 85, "name": "Action & Adventure", "slug": "action-adventure" }
    ]
  }
}
```
On `/nam`, `_id` is a string (`"2025"`) instead of an integer.

---

## 3. Known Quirks & Mandatory Deserialization Rules

1. **Empty Object `{}` for Image URLs**: `poster_url` and `thumb_url` occasionally come back as `{}` (empty JSON object) or `null` instead of a string. Deserializers MUST treat `{}` and `null` and `""` as `None`.
2. **String or Integer Numbers**: `pagination.totalItemsPerPage` (and sometimes other pagination counts) can be either an integer (`24`) or a string (`"1"`). Deserialize flexibly from both string and number.
3. **String or Integer `_id`**: Taxonomy `_id` is an integer on `/the-loai`, `/quoc-gia`, `/code` (`85`) and a string on `/nam` (`"2025"`). Deserialize to `String` flexibly.
4. **Stringified `vote_average`**: `tmdb.vote_average` is commonly a string like `"6.8"` or `"0.0"`, or `null`/number. Parse safely into `Option<f32>`.
5. **Dirty `server_name` Whitespace**: `episodes[].server_name` contains `\r\n` and multiple spaces (e.g., `"Vietsub\r\n                        #1"`). Normalize by collapsing whitespace (`split_whitespace().collect::<Vec<_>>().join(" ")`).
6. **`/danh-sach/hoat-hinh` returns HTTP 404**: Use `/the-loai/hoat-hinh` for Animation lists.
7. **Heavy Taxonomy Endpoints**: `/code` (~465KB) and `/dien-vien` (multi-MB) MUST NOT be prefetched on app startup. Only call on explicit user demand.
8. **Embed-Only Playback**: `server_data[]` only provides `link_embed` (`https://v9.streamvsmov.com/video/<uuid>`), not raw `.m3u8` URLs. Render inside an `<iframe>` with `referrerPolicy="no-referrer"` and block WebView `new_window` popups.
9. **Mixed Image Orientation**: `poster_url` and `thumb_url` may be swapped (portrait vs landscape) across different entries. Always render with `object-cover` inside fixed aspect-ratio containers and fall back gracefully between `poster_url` and `thumb_url`.
10. **Trailers / Upcoming Movies**: Movies with `status: "trailer"` may have `episodes: []` (empty array). UI must handle empty `episodes` cleanly (disable Play or show a clear message).
