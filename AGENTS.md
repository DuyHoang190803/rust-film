# AGENTS.md

Rules and architecture guidelines for AI coding agents working in **VSMOV Desktop** (`d:\Ca nhan\Rust`).

## 1. Architecture & Stack
- **Framework**: Tauri v2 desktop application for Windows.
- **Backend (`src-tauri/`)**: Rust (`tauri`, `reqwest` with HTTP/2 + `rustls-tls`, `tokio`, `serde`, `serde_json`, `url`, `thiserror`).
- **Frontend (`src/`)**: React 19, TypeScript (strict), Vite, Tailwind CSS v4, `lucide-react`, `@tauri-apps/api`.
- **Persistence**: Atomic local JSON file (`user_data.json` in `%APPDATA%\com.vsmov.desktop`) storing settings (`api_base_url`), watch history (Continue Watching), and favorites (My List). No SQLite or external DB.

## 2. Strict Data & API Boundaries
1. **No direct API calls from Frontend**: `src/` MUST NEVER call `fetch("https://vsmov.com/...")` or any movie API URL directly. All API calls MUST go through Tauri `invoke(...)` commands in `src-tauri/src/commands.rs` to preserve HTTP/2 pooling, in-memory TTL caching, and safe deserialization.
2. **Never hardcode Base API URL**: Do not hardcode `https://vsmov.com/api` inside frontend files or individual backend endpoint methods. Always read `api_base_url` dynamically from `UserStore` (default `https://vsmov.com/api`, editable in Settings).
3. **Consult API Docs First**: Always read `docs/vsmov-api.md` before modifying API structs, deserializers, or endpoint paths. VSMOV has non-uniform JSON wrappers and irregular types (e.g., `poster_url: {}`, stringified numbers, `\r\n` in `server_name`) that MUST be handled safely in `src-tauri/src/models.rs`.
4. **Never prefetch heavy taxonomies**: `/code` (~465KB) and `/dien-vien` (multi-MB) MUST only be fetched on demand, never during app startup.

## 3. UI & Performance Standards (60fps Netflix UX)
- **Palette**: Background `#141414`, card/surface `#181818`, accent `#E50914`, high-contrast white/zinc typography.
- **Zero Layout Shift**: Always reserve fixed aspect ratios (`aspect-[2/3]` for posters, `aspect-video` for backdrops) and show shimmer skeletons while loading.
- **GPU-only Animations**: Only animate `transform` and `opacity` (never animate `width`, `height`, `top`, `left`, or `box-shadow` continuously).
- **Images**: Use `loading="lazy"` and `decoding="async"` on cards, with graceful fallback placeholders when `poster_url` or `thumb_url` is `null` or broken.
- **Popup Protection**: Video playback uses `link_embed` inside an `<iframe>`; keep Tauri WebView2 `on_new_window` set to `Deny` so embed ad-popups cannot open new windows.
- **Keep dependencies minimal**: Avoid adding Redux, React Router, heavy UI kits, or redundant crates unless clearly required.

## 4. Windows Build & Verification Commands
> Note: PowerShell execution policy may block `npm.ps1`. Always run `npm.cmd` instead of `npm`.

Run all checks before completing any code change:
- **Frontend typecheck + bundle** (from repo root):
  ```powershell
  npm.cmd run build
  ```
- **Rust unit tests** (from `src-tauri/`):
  ```powershell
  cargo test
  ```
- **Rust compile check** (from `src-tauri/`):
  ```powershell
  cargo check
  ```
