mod api;
mod cache;
mod commands;
mod imdb;
mod models;
mod storage;
mod tmdb;

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

use crate::api::VsmovClient;
use crate::imdb::ImdbRatingsStore;
use crate::storage::UserStore;

const IFRAME_PROGRESS_BRIDGE_JS: &str = r#"
(function() {
  if (window === window.top) return;
  if (window.__vsmovBridgeInstalled) return;
  window.__vsmovBridgeInstalled = true;

  if (/(^|\.)streamvsmov\.com$/.test(location.hostname)) {
    var playerStyle = new CSSStyleSheet();
    playerStyle.replaceSync(".jwplayer .jw-logo-button, .jwplayer .jw-logo { display: none !important; }");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, playerStyle];
  }

  var seekTarget = null;
  var seekDone = false;
  var seekAttempts = 0;
  var lastEmitMs = 0;
  var attachedVideo = null;
  var jwFirstFrameBound = false;

  function clearEmbedResumeStorage() {
    try {
      var keys = [];
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        if (k && k.indexOf("PlayerPosition-") === 0) {
          keys.push(k);
        }
      }
      for (var j = 0; j < keys.length; j++) {
        window.localStorage.removeItem(keys[j]);
      }
    } catch (_) {}
  }

  clearEmbedResumeStorage();

  function postToHost(payload) {
    try {
      if (window.top) {
        window.top.postMessage(payload, "*");
      }
    } catch (_) {}
  }

  function getClampedTarget(video) {
    if (seekTarget === null) return null;
    if (video && isFinite(video.duration) && video.duration > 5) {
      return Math.min(seekTarget, Math.max(0, video.duration - 5));
    }
    return seekTarget;
  }

  function bindJwFirstFrame() {
    if (jwFirstFrameBound || typeof window.jwplayer !== "function") return;
    try {
      var jw = window.jwplayer();
      if (jw && typeof jw.on === "function") {
        jwFirstFrameBound = true;
        jw.on("firstFrame", function() {
          clearEmbedResumeStorage();
          if (seekTarget !== null && !seekDone) {
            setTimeout(applySeek, 50);
          }
        });
      }
    } catch (_) {}
  }

  function applySeek() {
    if (seekTarget === null || seekDone) return;
    clearEmbedResumeStorage();
    bindJwFirstFrame();
    var video = attachedVideo || document.querySelector("video");
    var clamped = getClampedTarget(video);
    if (clamped === null) return;

    if (typeof window.jwplayer === "function") {
      try {
        var jw = window.jwplayer();
        if (jw && typeof jw.seek === "function") {
          jw.seek(clamped);
        }
      } catch (_) {}
    }

    if (video && video.readyState >= 1) {
      if (Math.abs(video.currentTime - clamped) <= 2.5) {
        seekDone = true;
        seekTarget = null;
        return;
      }
      if (seekAttempts < 10) {
        seekAttempts++;
        try {
          video.currentTime = clamped;
        } catch (_) {}
      }
    }
  }

  function emitProgress(video, force) {
    if (!video || !isFinite(video.currentTime)) return;
    if (seekTarget !== null && !seekDone) {
      var clamped = getClampedTarget(video);
      if (clamped !== null && Math.abs(video.currentTime - clamped) <= 2.5) {
        seekDone = true;
        seekTarget = null;
      } else if (video.currentTime < 3 && seekAttempts < 8) {
        applySeek();
        return;
      } else if (seekAttempts >= 8) {
        seekDone = true;
        seekTarget = null;
      }
    }

    var now = Date.now();
    if (!force && now - lastEmitMs < 1000) return;
    lastEmitMs = now;

    postToHost({
      type: "VSMOV_PROGRESS",
      currentTime: video.currentTime,
      duration: isFinite(video.duration) ? video.duration : 0,
      paused: !!video.paused,
      ended: !!video.ended,
      href: location.href
    });
  }

  // Intercept native Video PiP so clicking VSMov's PiP button triggers Tauri's Always-On-Top Mini-Player (with real subtitles!)
  if (typeof HTMLVideoElement !== "undefined" && HTMLVideoElement.prototype) {
    HTMLVideoElement.prototype.requestPictureInPicture = function() {
      postToHost({ type: "VSMOV_TOGGLE_MINI_PLAYER" });
      return Promise.resolve(null);
    };
  }

  function attachVideo(video) {
    if (!video || video === attachedVideo) return;
    attachedVideo = video;

    ["loadedmetadata", "loadeddata", "canplay", "playing"].forEach(function(evt) {
      video.addEventListener(evt, function() {
        if (seekTarget !== null && !seekDone) applySeek();
      });
    });

    video.addEventListener("timeupdate", function() {
      emitProgress(video, false);
    });
    video.addEventListener("seeked", function() {
      emitProgress(video, true);
    });
    video.addEventListener("pause", function() {
      emitProgress(video, true);
    });
    video.addEventListener("ended", function() {
      emitProgress(video, true);
    });

    postToHost({ type: "VSMOV_IFRAME_READY", href: location.href });
    if (seekTarget !== null && !seekDone) {
      applySeek();
    }
  }

  function scanForVideo() {
    var v = document.querySelector("video");
    if (v) attachVideo(v);
  }

  window.addEventListener("message", function(e) {
    if (!e || !e.data || e.data.type !== "VSMOV_SEEK") return;
    var t = Number(e.data.time);
    if (!isFinite(t) || t <= 0) return;
    clearEmbedResumeStorage();
    seekTarget = t;
    seekDone = false;
    seekAttempts = 0;
    scanForVideo();
    applySeek();
  });

  window.addEventListener("pagehide", function() {
    if (attachedVideo) emitProgress(attachedVideo, true);
  });
  window.addEventListener("beforeunload", function() {
    if (attachedVideo) emitProgress(attachedVideo, true);
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scanForVideo);
  } else {
    scanForVideo();
  }

  try {
    var observer = new MutationObserver(scanForVideo);
    observer.observe(document.documentElement || document, {
      childList: true,
      subtree: true
    });
  } catch (_) {}

  setInterval(scanForVideo, 500);
  postToHost({ type: "VSMOV_IFRAME_READY", href: location.href });
})();
"#;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let client = VsmovClient::new().expect("failed to initialize HTTP client");

    tauri::Builder::default()
        .manage(client)
        .manage(commands::PointerTracker::default())
        .manage(commands::MiniPlayerState::default())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app data dir");
            let user_store = UserStore::load_or_create(&app_data_dir);
            let imdb_store = ImdbRatingsStore::new(&app_data_dir);
            app.manage(user_store);
            app.manage(imdb_store);

            // Build main frameless window programmatically so we can block embed ad-popups.
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("VSMOV")
                .inner_size(1280.0, 760.0)
                .min_inner_size(960.0, 600.0)
                .decorations(false)
                .center()
                .initialization_script_for_all_frames(IFRAME_PROGRESS_BRIDGE_JS)
                .on_new_window(|_url, _features| tauri::webview::NewWindowResponse::Deny)
                .build()?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_home_sections,
            commands::get_movie_detail,
            commands::get_related_seasons,
            commands::get_episode_thumbnails,
            commands::search_movies,
            commands::browse_movies,
            commands::get_taxonomies,
            commands::get_codes,
            commands::get_actors,
            commands::get_user_data,
            commands::record_watch_history,
            commands::update_watch_progress,
            commands::remove_watch_history,
            commands::toggle_favorite,
            commands::update_api_base_url,
            commands::test_api_connection,
            commands::clear_cache,
            commands::set_player_pointer_tracking,
            commands::set_mini_player_mode,
            commands::update_tmdb_api_key,
            commands::test_tmdb_key,
            commands::get_tmdb_genres,
            commands::get_tmdb_chart,
            commands::resolve_tmdb_to_vsmov,
            commands::get_imdb_rating,
            commands::set_movie_rating,
            commands::toggle_watched,
            commands::update_language,
        ])
        .run(tauri::generate_context!())
        .expect("error while running VSMOV application");
}
