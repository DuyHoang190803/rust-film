mod api;
mod cache;
mod commands;
mod imdb;
mod models;
mod network_panel;
mod storage;
mod tmdb;
#[cfg(windows)]
mod window_motion;

use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::api::VsmovClient;
use crate::imdb::ImdbRatingsStore;
use crate::storage::UserStore;

const IFRAME_PROGRESS_BRIDGE_JS: &str = concat!(
    r##"
(function() {
  if (window === window.top) return;
  if (window.__vsmovBridgeInstalled) return;
  window.__vsmovBridgeInstalled = true;

  if (/(^|\.)streamvsmov\.com$/.test(location.hostname)) {
    if (location.pathname.startsWith("/video/")) {
      try { configurePlaybackBuffer(); } catch (_) {}
    }
    var playerStyle = new CSSStyleSheet();
    playerStyle.replaceSync(
      ".vsmov-player-brand, .jwplayer .jw-logo-button, .jwplayer .jw-logo { display: none !important; }" +
      "html[data-vsmov-mini-controls-hidden] :is(.jw-controlbar, .jw-display, .jw-controls-backdrop, .jw-title, #player_top) { display: none !important; }" +
      "html[data-vsmov-fullscreen] .b_func .item-max { display: none !important; }" +
      "html[data-vsmov-fullscreen] .b_func .item-min { display: flex !important; }"
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, playerStyle];
  }

"##,
    include_str!("hls_prefetch.js"),
    r##"
  function configurePlaybackBuffer() {
    var configured = new WeakSet();
    var prefetch = createHlsPrefetch();

    // JW Player forwards pLoader to HLS.js, which passes the live controller config.
    function VodPlaylistLoader(hlsConfig) {
      var loader = new hlsConfig.loader(hlsConfig);
      var load = loader.load;
      loader.load = function(context, requestConfig, callbacks) {
        var onSuccess = callbacks.onSuccess;
        return load.call(this, context, requestConfig, { ...callbacks,
          onSuccess: function(response, ...rest) {
            if (typeof response.data === "string" &&
                /^#EXT-X-(?:ENDLIST|PLAYLIST-TYPE:VOD)\s*$/m.test(response.data)) {
              hlsConfig.maxBufferLength = 90;
              hlsConfig.maxMaxBufferLength = 120;
              hlsConfig.maxBufferSize = 48 * 1024 * 1024;
              hlsConfig.backBufferLength = 15;
              prefetch.registerPlaylist(hlsConfig, response.data, response.url || context.url);
            }
            return onSuccess.call(this, response, ...rest);
          }
        });
      };
      return loader;
    }

    function wrapFactory(factory) {
      return new Proxy(factory, {
        apply: function(target, receiver, args) {
          var player = Reflect.apply(target, receiver, args);
          if (!player || typeof player.setup !== "function" || configured.has(player)) return player;
          var setup = player.setup;
          player.setup = function(options, ...rest) {
            if (options?.hlsjsConfig && !options.hlsjsConfig.pLoader) {
              var hlsjsConfig = { ...options.hlsjsConfig, pLoader: VodPlaylistLoader };
              if (!hlsjsConfig.fLoader) hlsjsConfig.fLoader = prefetch.fragmentLoader;
              options = { ...options, hlsjsConfig };
            }
            return setup.call(this, options, ...rest);
          };
          configured.add(player);
          return player;
        }
      });
    }

    if (typeof window.jwplayer === "function") {
      window.jwplayer = wrapFactory(window.jwplayer);
      return;
    }
    Object.defineProperty(window, "jwplayer", {
      configurable: true,
      enumerable: true,
      set: function(factory) {
        Object.defineProperty(window, "jwplayer", {
          configurable: true,
          enumerable: true,
          writable: true,
          value: typeof factory === "function" ? wrapFactory(factory) : factory
        });
      }
    });
  }

  var seekTarget = null;
  var lastSeekRequest = null;
  var lastEmitMs = 0;
  var attachedVideo = null;
  var jwFirstFrameBound = false;
  var miniPlayer = false;
  var playbackPreferences = null;
  var dragStart = null;
  var draggedAt = 0;

  function requestHostFullscreen() {
    postToHost({ type: "VSMOV_TOGGLE_FULLSCREEN" });
  }
  if (/(^|\.)streamvsmov\.com$/.test(location.hostname) && typeof Element.prototype.requestFullscreen === "function") {
    Element.prototype.requestFullscreen = function() {
      requestHostFullscreen();
      return Promise.resolve();
    };
  }

  function fullscreenControl(target) {
    return target instanceof Element && target.closest(".item-max, .item-min, .jw-icon-fullscreen");
  }
  window.addEventListener("pointerover", function(e) {
    var control = fullscreenControl(e.target);
    if (control && control !== fullscreenControl(e.relatedTarget)) postToHost({ type: "VSMOV_PREPARE_FULLSCREEN" });
  }, true);
  window.addEventListener("pointerdown", function(e) {
    if (e.button === 0 && fullscreenControl(e.target)) postToHost({ type: "VSMOV_PREPARE_FULLSCREEN" });
  }, true);
  window.addEventListener("click", function(e) {
    if (!fullscreenControl(e.target)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    requestHostFullscreen();
  }, true);

  window.addEventListener("keydown", function(e) {
    if (!e.ctrlKey && !e.altKey && !e.metaKey &&
        (e.key === "F11" || (e.key.toLowerCase() === "f" &&
         !(e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable]"))))) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) requestHostFullscreen();
      return;
    }
    if (e.key !== "Escape" || e.repeat || document.fullscreenElement) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    postToHost({ type: "VSMOV_ESCAPE" });
  }, true);

  window.addEventListener("pointerdown", function(e) {
    dragStart = null;
    if (!miniPlayer || e.button !== 0 || !(e.target instanceof Element)) return;
    if (!e.target.closest("#rp-player, .jwplayer, video")) return;
    if (e.target.closest("button, a, input, select, [role=button], .jw-controlbar, .jw-display-icon-container, .jw-settings-menu")) return;
    dragStart = { x: e.clientX, y: e.clientY, id: e.pointerId };
  }, true);
  window.addEventListener("pointermove", function(e) {
    if (!dragStart || dragStart.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - dragStart.x, e.clientY - dragStart.y) < 6) return;
    dragStart = null;
    draggedAt = Date.now();
    e.preventDefault();
    postToHost({ type: "VSMOV_DRAG_MINI" });
  }, true);
  ["pointerup", "pointercancel"].forEach(function(evt) {
    window.addEventListener(evt, function() { dragStart = null; }, true);
  });
  window.addEventListener("click", function(e) {
    if (Date.now() - draggedAt < 450) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);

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
        jw.on("error", function() { postToHost({ type: "VSMOV_PLAYBACK_ERROR" }); });
        jw.on("firstFrame", function() {
          clearEmbedResumeStorage();
          applySeek();
        });
      }
    } catch (_) {}
  }

  function applySeek() {
    var video = attachedVideo;
    if (seekTarget === null || !video || video.readyState < 2) return;
    var clamped = getClampedTarget(video);
    seekTarget = null;
    if (Math.abs(video.currentTime - clamped) <= 2.5) return;

    if (typeof window.jwplayer === "function") {
      try {
        var jw = window.jwplayer();
        if (jw && typeof jw.seek === "function") {
          jw.seek(clamped);
          return;
        }
      } catch (_) {}
    }

    try { video.currentTime = clamped; } catch (_) {}
  }

  function emitProgress(video, force) {
    if (!video || !isFinite(video.currentTime)) return;
    if (seekTarget !== null) return;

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
    applyPlaybackPreferences(video);
    bindJwFirstFrame();
    video.addEventListener("error", function() {
      if (video === attachedVideo) postToHost({ type: "VSMOV_PLAYBACK_ERROR" });
    });

    function reportMediaSettings() {
      if (!playbackPreferences || video !== attachedVideo) return;
      postToHost({ type: "VSMOV_MEDIA_SETTINGS", volume: video.volume,
        muted: video.muted, rate: video.playbackRate });
    }
    video.addEventListener("volumechange", reportMediaSettings);
    video.addEventListener("ratechange", reportMediaSettings);

    function postPauseState() {
      postToHost({ type: "VSMOV_PAUSE_STATE", paused: video.paused && !video.ended });
    }

    ["play", "pause", "ended"].forEach(function(evt) {
      video.addEventListener(evt, postPauseState);
    });

    video.addEventListener("canplay", applySeek);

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
    postPauseState();
    applySeek();
  }

  function scanForVideo() {
    var v = document.querySelector("video");
    if (v) attachVideo(v);
  }

  function applyPlaybackPreferences(video) {
    if (!video || !playbackPreferences) return;
    var prefs = playbackPreferences;
    if (typeof prefs.volume === "number" && isFinite(prefs.volume)) video.volume = Math.max(0, Math.min(1, prefs.volume));
    if (typeof prefs.muted === "boolean") video.muted = prefs.muted;
    if (typeof prefs.rate === "number" && prefs.rate >= 0.25 && prefs.rate <= 4) video.playbackRate = prefs.rate;
  }

  window.addEventListener("message", function(e) {
    if (e.source !== window.top || !e.data) return;
    if (e.data.type === "VSMOV_MINI_CONTROLS") {
      miniPlayer = e.data.mini === true;
      if (!miniPlayer) dragStart = null;
      document.documentElement.toggleAttribute("data-vsmov-mini-controls-hidden", e.data.hidden === true);
      document.documentElement.toggleAttribute("data-vsmov-fullscreen", e.data.fullscreen === true);
      return;
    }
    if (e.data.type === "VSMOV_PLAYBACK_COMMAND") {
      var video = attachedVideo || document.querySelector("video");
      if (!video) return;
      switch (e.data.action) {
        case "pause": if (!video.paused) video.pause(); break;
        case "toggle": if (video.paused) video.play().catch(function() {}); else video.pause(); break;
        case "mute": video.muted = !video.muted; break;
        case "back": video.currentTime = Math.max(0, video.currentTime - 10); break;
        case "forward":
          if (isFinite(video.duration)) video.currentTime = Math.min(video.duration, video.currentTime + 10);
          break;
      }
      return;
    }
    if (e.data.type === "VSMOV_MEDIA_SETTINGS") {
      playbackPreferences = e.data.prefs || {};
      applyPlaybackPreferences(attachedVideo);
      return;
    }
    if (e.data.type !== "VSMOV_SEEK") return;
    var t = Number(e.data.time);
    if (!isFinite(t) || t < 0 || t === lastSeekRequest) return;
    clearEmbedResumeStorage();
    lastSeekRequest = t;
    seekTarget = t;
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
"##
);

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(windows)]
    let builder = builder
        .manage(window_motion::MotionPreview::default())
        .manage(window_motion::StartupLayer::default());
    builder
        .manage(commands::PointerTracker::default())
        .manage(commands::MiniPlayerState::default())
        .manage(network_panel::NetworkPanel::default())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Focused(false)) {
                let _ = window.emit("vsmov-player-deactivated", ());
            }
            #[cfg(windows)]
            if matches!(
                event,
                tauri::WindowEvent::Focused(_) | tauri::WindowEvent::Resized(_)
            ) {
                update_webview_memory_target(window);
            }
        })
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app data dir");
            let user_store = UserStore::load_or_create(&app_data_dir);
            #[cfg(windows)]
            let splash = app
                .state::<window_motion::StartupLayer>()
                .show(app.handle(), &user_store);
            app.manage(VsmovClient::new().expect("failed to initialize HTTP client"));
            let imdb_store = ImdbRatingsStore::new(&app_data_dir);
            app.manage(user_store);
            app.manage(imdb_store);

            // Build main frameless window programmatically so we can block embed ad-popups.
            let window =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("VSMOV")
                    .inner_size(1280.0, 760.0)
                    .min_inner_size(960.0, 600.0)
                    .decorations(false)
                    .visible(false)
                    .background_color(tauri::window::Color(12, 11, 14, 255))
                    .center()
                    .initialization_script_for_all_frames(IFRAME_PROGRESS_BRIDGE_JS)
                    .on_new_window(|_url, _features| tauri::webview::NewWindowResponse::Deny)
                    .build()?;
            #[cfg(windows)]
            if let Some(rect) = splash {
                app.state::<window_motion::StartupLayer>()
                    .attach(&window, &rect);
            }
            #[cfg(not(windows))]
            let _ = window;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::show_startup_window,
            commands::finish_startup_window,
            commands::get_home_sections,
            commands::get_cached_home_sections,
            commands::refresh_home_section,
            commands::save_workspace,
            commands::restore_backup,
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
            network_panel::set_network_capture,
            network_panel::network_snapshot,
            commands::set_mini_player_mode,
            commands::prepare_window_motion,
            commands::set_player_fullscreen,
            commands::toggle_animated_maximize,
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

#[cfg(windows)]
fn update_webview_memory_target(window: &tauri::Window) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use windows::core::Interface;

    let Some(webview) = window.app_handle().get_webview_window(window.label()) else {
        return;
    };
    let window = window.clone();
    let _ = webview.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        let Ok(core) = core.cast::<ICoreWebView2_19>() else {
            return;
        };
        let target = if window.is_minimized().unwrap_or(false) {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
        } else {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
        };
        let mut current = COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL;
        if core.MemoryUsageTargetLevel(&mut current).is_ok() && current != target {
            let _ = core.SetMemoryUsageTargetLevel(target);
        }
    });
}
