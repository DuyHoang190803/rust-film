import { getWorkspace, setWorkspace, useWorkspace } from "../services/workspace";
import { displayTitle, episodeLabel, useI18n } from "../i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Activity,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Copy,
  Film,
  BookmarkPlus,
  Pin,
  Layers,
  ListVideo,
  Maximize,
  Minimize,
  Minus,
  PictureInPicture2,
  Play,
  Server,
  SkipForward,
  Square,
  X,
} from "lucide-react";
import { CatalogImage } from "./CatalogImage";
import { GlassSelect } from "./GlassSelect";
import { NetworkPanel, usePlayerNetworkCapture } from "./NetworkPanel";
import {
  formatTimestamp,
  parseEpisodeNumber,
  pickBackdropUrl,
  tauriApi,
} from "../services/tauriApi";
import type {
  EpisodeMeta,
  EpisodeProgress,
  MovieDetail,
  PlayerSession,
  SeasonItem,
  SceneBookmark,
  WatchHistoryEntry,
} from "../types/movie";

interface VideoPlayerModalProps {
  session: PlayerSession | null;
  savedHistory?: WatchHistoryEntry;
  seasons: SeasonItem[];
  episodeThumbnails: EpisodeMeta[];
  onClose: () => void;
  onSaveScene: (scene: SceneBookmark) => void;
  onSwitchMovie: (
    movie: MovieDetail,
    serverIndex: number,
    episodeIndex: number,
  ) => void;
  onRecordHistory: (entry: WatchHistoryEntry) => void;
  onUpdateProgress: (
    slug: string,
    episodeSlug: string,
    serverName: string,
    positionSecs: number,
    durationSecs: number,
  ) => void;
}

interface ProgressSnapshot {
  slug: string;
  episodeSlug: string;
  serverName: string;
  currentTime: number;
  duration: number;
}

type AutoNextPlan =
  | { kind: "episode"; label: string; nextIndex: number; secondsLeft: number }
  | { kind: "season"; label: string; nextMovie: MovieDetail; secondsLeft: number };

const CONTROLS_HIDE_DELAY_MS = 3000;
const DEFAULT_MEDIA = { volume: 1, muted: false, rate: 1 };
const MINI_CORNERS = [
  ["NorthWest", "top-0 left-0 cursor-nwse-resize"],
  ["NorthEast", "top-0 right-0 cursor-nesw-resize"],
  ["SouthWest", "bottom-0 left-0 cursor-nesw-resize"],
  ["SouthEast", "bottom-0 right-0 cursor-nwse-resize"],
] as const;

export function VideoPlayerModal({
  session,
  savedHistory,
  seasons,
  episodeThumbnails,
  onClose,
  onSaveScene,
  onSwitchMovie,
  onRecordHistory,
  onUpdateProgress,
}: VideoPlayerModalProps) {
  const { lang, t } = useI18n();
  const [serverIndex, setServerIndex] = useState(0);
  const [episodeIndex, setEpisodeIndex] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [networkOpen, setNetworkOpen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [pointerInside, setPointerInside] = useState(false);
  const [pausedEmbed, setPausedEmbed] = useState<string | null>(null);
  const [miniControlsIdle, setMiniControlsIdle] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isMiniPlayer, setIsMiniPlayer] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [resumeBanner, setResumeBanner] = useState<string | null>(null);
  const [autoNextEnabled, setAutoNextEnabled] = useWorkspace("player.autoNext", true);
  const [pinned, setPinned] = useWorkspace("mini.pinned", true);
  const [media, setMedia] = useWorkspace("player.media", DEFAULT_MEDIA);
  const [stopAfterEpisode, setStopAfterEpisode] = useState(false);
  const [showPlayerOptions, setShowPlayerOptions] = useState(false);
  const [sceneDraft, setSceneDraft] = useState<{ time: number; note: string } | null>(null);
  const drawerButton = useRef<HTMLButtonElement>(null);
  const networkButton = useRef<HTMLButtonElement>(null);
  const drawerClose = useRef<HTMLButtonElement>(null);
  const escapeRef = useRef<() => void>(() => {});
  const fullscreenRef = useRef<() => void>(() => {});
  const transitionRef = useRef(false);
  const stopRef = useRef(false);
  stopRef.current = stopAfterEpisode || !autoNextEnabled;
  const [autoNextPlan, setAutoNextPlan] = useState<AutoNextPlan | null>(null);
  const [switchingSeason, setSwitchingSeason] = useState(false);
  const [playbackError, setPlaybackError] = useState(false);
  const [sourceAttempt, setSourceAttempt] = useState(0);
  const networkVisible = networkOpen && !isMiniPlayer;
  const captureError = usePlayerNetworkCapture(Boolean(session));
  const sidePanelVisible = drawerOpen || networkVisible;

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const idleTimerRef = useRef<number | null>(null);
  const barHoveredRef = useRef(false);
  const savedHistoryRef = useRef<WatchHistoryEntry | undefined>(savedHistory);
  savedHistoryRef.current = savedHistory;

  // Immediate in-session per-episode progress cache so fast Ep6 -> Ep5 -> Ep6 switches never race IPC
  const localProgressMapRef = useRef<Record<string, Record<string, EpisodeProgress>>>({});
  const pendingResumeRef = useRef<number | null>(null);
  const resumeStartedAtRef = useRef<number>(0);
  const resumeBannerShownRef = useRef<boolean>(false);
  const latestProgressRef = useRef<ProgressSnapshot | null>(null);
  const lastSavedSecsRef = useRef<number>(0);
  const lastSavedAtRef = useRef<number>(0);
  const endedTriggeredForEpRef = useRef<string | null>(null);

  useEffect(() => {
    const win = getCurrentWindow();
    win.isMaximized().then(setIsMaximized).catch(() => {});
    const unlistenPromise = win.onResized(() => {
      win.isMaximized().then(setIsMaximized).catch(() => {});
    });
    return () => {
      unlistenPromise.then((u) => u()).catch(() => {});
    };
  }, []);

  const clearHideTimer = useCallback(() => {
    if (idleTimerRef.current) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  const scheduleHideBar = useCallback(() => {
    clearHideTimer();
    if (sidePanelVisible || barHoveredRef.current) return;
    idleTimerRef.current = window.setTimeout(() => {
      if (!barHoveredRef.current) {
        setControlsVisible(false);
      }
    }, CONTROLS_HIDE_DELAY_MS);
  }, [clearHideTimer, sidePanelVisible]);

  const handlePointerActivity = useCallback(() => {
    setControlsVisible(true);
    scheduleHideBar();
  }, [scheduleHideBar]);

  useEffect(() => {
    if (!session) return;
    setServerIndex(session.serverIndex);
    setEpisodeIndex(session.episodeIndex);
    setDrawerOpen(false);
    setControlsVisible(true);
    setAutoNextPlan(null);
    setShowPlayerOptions(false);
    setSceneDraft(null);
  }, [session]);

  const activeServer = session?.movie.episodes[serverIndex];
  const activeEpisode = activeServer?.server_data[episodeIndex];
  const embedUrl = activeEpisode?.link_embed;
  const miniPaused = isMiniPlayer && pausedEmbed === embedUrl;
  const hideMiniControls = miniPaused && !pointerInside && miniControlsIdle;

  useEffect(() => {
    setPausedEmbed(null);
    setPlaybackError(false);
  }, [embedUrl]);

  useEffect(() => {
    setMiniControlsIdle(false);
    if (!miniPaused || pointerInside) return;
    const timer = window.setTimeout(() => setMiniControlsIdle(true), CONTROLS_HIDE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [miniPaused, pointerInside]);

  const syncEmbedControls = useCallback(() => {
    iframeRef.current?.contentWindow?.postMessage(
      { type: "VSMOV_MINI_CONTROLS", mini: isMiniPlayer, fullscreen: isFullscreen, hidden: hideMiniControls },
      "*",
    );
  }, [hideMiniControls, isMiniPlayer, isFullscreen]);

  const sendPlaybackCommand = useCallback((action: "pause" | "toggle" | "mute" | "back" | "forward") => {
    iframeRef.current?.contentWindow?.postMessage({ type: "VSMOV_PLAYBACK_COMMAND", action }, "*");
  }, []);

  useEffect(() => {
    if (!session) return;
    const unlisten = listen("vsmov-player-deactivated", () => sendPlaybackCommand("pause"));
    return () => { void unlisten.then((remove) => remove()).catch(console.error); };
  }, [session, sendPlaybackCommand]);

  const sendMediaSettings = useCallback(() => {
    iframeRef.current?.contentWindow?.postMessage({type: "VSMOV_MEDIA_SETTINGS", prefs: getWorkspace("player.media", DEFAULT_MEDIA)}, "*");
  }, []);

  useEffect(() => {
    syncEmbedControls();
  }, [embedUrl, syncEmbedControls]);

  const thumbnailByNum = useMemo(() => {
    const map: Record<number, EpisodeMeta> = {};
    for (const t of episodeThumbnails) {
      map[t.episode_number] = t;
    }
    return map;
  }, [episodeThumbnails]);

  const nextSeasonItem = useMemo(() => {
    if (!session || seasons.length <= 1) return null;
    const idx = seasons.findIndex((s) => s.slug === session.movie.slug);
    if (idx >= 0 && idx + 1 < seasons.length) {
      return seasons[idx + 1];
    }
    return null;
  }, [session, seasons]);

  const flushLatestProgress = useCallback(() => {
    const snap = latestProgressRef.current;
    if (!snap || snap.currentTime <= 0) return;
    lastSavedSecsRef.current = snap.currentTime;
    lastSavedAtRef.current = Date.now();
    if (!localProgressMapRef.current[snap.slug]) {
      localProgressMapRef.current[snap.slug] = {};
    }
    localProgressMapRef.current[snap.slug][snap.episodeSlug] = {
      position_secs: snap.currentTime,
      duration_secs: snap.duration,
      server_name: snap.serverName,
      updated_at: Math.floor(Date.now() / 1000),
    };
    onUpdateProgress(
      snap.slug,
      snap.episodeSlug,
      snap.serverName,
      snap.currentTime,
      snap.duration,
    );
  }, [onUpdateProgress]);

  const sendSeekIfPending = useCallback(() => {
    const target = pendingResumeRef.current;
    if (target === null || target < 0) return;
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage({ type: "VSMOV_SEEK", time: target }, "*");
    } catch {
      // Ignore postMessage failure
    }
    if (!resumeBannerShownRef.current) {
      resumeBannerShownRef.current = true;
      const msg = t("player.resumeFrom", { time: formatTimestamp(target) });
      setResumeBanner(msg);
      window.setTimeout(() => {
        setResumeBanner((cur) => (cur === msg ? null : cur));
      }, 3200);
    }
  }, [t]);

  // Record history & prepare per-episode resume point when active episode changes
  useEffect(() => {
    if (!session || !activeServer || !activeEpisode) return;

    const hist = savedHistoryRef.current;
    const localEp =
      localProgressMapRef.current[session.movie.slug]?.[activeEpisode.slug];
    const storedEp =
      hist?.slug === session.movie.slug
        ? hist.episodes?.[activeEpisode.slug]
        : undefined;
    const topLevelEp =
      hist &&
      hist.slug === session.movie.slug &&
      hist.episode_slug === activeEpisode.slug
        ? {
            position_secs: hist.position_secs,
            duration_secs: hist.duration_secs,
          }
        : undefined;

    const savedPos =
      localEp?.position_secs ??
      storedEp?.position_secs ??
      topLevelEp?.position_secs ??
      0;
    const savedDur =
      localEp?.duration_secs ??
      storedEp?.duration_secs ??
      topLevelEp?.duration_secs ??
      0;

    const sceneTime = serverIndex === session.serverIndex && episodeIndex === session.episodeIndex
      ? session.startAt
      : undefined;
    const shouldResume = sceneTime !== undefined ||
      (savedPos > 5 && (savedDur <= 0 || savedPos < savedDur - 15));
    setStopAfterEpisode(false);

    pendingResumeRef.current = sceneTime ?? (shouldResume ? savedPos : null);
    setSceneDraft(null);
    resumeStartedAtRef.current = Date.now();
    resumeBannerShownRef.current = false;
    endedTriggeredForEpRef.current = null;
    setAutoNextPlan(null);
    setResumeBanner(null);

    latestProgressRef.current = null;
    lastSavedSecsRef.current = savedPos;
    lastSavedAtRef.current = Date.now();

    onRecordHistory({
      slug: session.movie.slug,
      name: session.movie.name,
      origin_name: session.movie.origin_name,
      poster_url: session.movie.poster_url,
      thumb_url: session.movie.thumb_url,
      episode_slug: activeEpisode.slug,
      episode_name: activeEpisode.name,
      server_name: activeServer.server_name,
      updated_at: Math.floor(Date.now() / 1000),
      position_secs: shouldResume ? savedPos : 0,
      duration_secs: savedDur,
    });

    return () => {
      flushLatestProgress();
    };
  }, [
    session,
    activeServer?.server_name,
    activeEpisode?.slug,
    activeEpisode?.name,
    onRecordHistory,
    flushLatestProgress,
  ]);

  const triggerAutoNext = useCallback(() => {
    if (!session || !activeServer || !activeEpisode) return;
    const epKey = `${session.movie.slug}:${activeEpisode.slug}`;
    if (endedTriggeredForEpRef.current === epKey) return;
    endedTriggeredForEpRef.current = epKey;

    if (episodeIndex < activeServer.server_data.length - 1) {
      const nextEp = activeServer.server_data[episodeIndex + 1];
      const label =
        episodeLabel(lang, nextEp.name);
      setAutoNextPlan({
        kind: "episode",
        label,
        nextIndex: episodeIndex + 1,
        secondsLeft: 5,
      });
      return;
    }

    if (nextSeasonItem) {
      tauriApi
        .getMovieDetail(nextSeasonItem.slug)
        .then((nextMovie) => {
          if (stopRef.current || nextMovie.episodes.length === 0) return;
          const seasonTitle = nextSeasonItem.season_number
            ? t("detail.season", { num: nextSeasonItem.season_number })
            : displayTitle(lang, nextMovie.name, nextMovie.origin_name).primary;
          setAutoNextPlan({
            kind: "season",
            label: `${seasonTitle} · ${episodeLabel(lang, "1")}`,
            nextMovie,
            secondsLeft: 5,
          });
        })
        .catch(() => {});
    }
  }, [session, activeServer, activeEpisode, episodeIndex, nextSeasonItem, lang, t]);

  // Countdown tick for Auto-Next Episode / Auto-Next Season
  useEffect(() => {
    if (!autoNextPlan || stopAfterEpisode || !autoNextEnabled) return;
    if (autoNextPlan.secondsLeft <= 0) {
      if (autoNextPlan.kind === "episode") {
        setEpisodeIndex(autoNextPlan.nextIndex);
      } else {
        onSwitchMovie(autoNextPlan.nextMovie, 0, 0);
      }
      setAutoNextPlan(null);
      return;
    }

    const timer = window.setTimeout(() => {
      setAutoNextPlan((prev) =>
        prev ? { ...prev, secondsLeft: prev.secondsLeft - 1 } : null,
      );
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [autoNextPlan, autoNextEnabled, stopAfterEpisode, onSwitchMovie]);

  const toggleMiniPlayerRef = useRef<() => void>(() => {});

  const toggleMiniPlayer = useCallback(async () => {
    if (transitionRef.current) return;
    transitionRef.current = true;
    const next = !isMiniPlayer;
    try {
      const applied = await tauriApi.setMiniPlayerMode(next);
      setIsMiniPlayer(applied);
      if (applied) {
        setDrawerOpen(false);
        setIsFullscreen(false);
      }
    } catch {
      setControlsVisible(true);
    } finally {
      transitionRef.current = false;
    }
  }, [isMiniPlayer]);

  toggleMiniPlayerRef.current = toggleMiniPlayer;

  // Listen to bridge messages from embed iframe (VSMOV_IFRAME_READY / VSMOV_PROGRESS / VSMOV_TOGGLE_MINI_PLAYER)
  useEffect(() => {
    if (!session || !activeServer || !activeEpisode) return;

    const onMessage = (e: MessageEvent) => {
      const data = e.data;
      if (!data || typeof data !== "object" || e.source !== iframeRef.current?.contentWindow) return;

      if (data.type === "VSMOV_ESCAPE") {
        escapeRef.current();
        return;
      }
      if (data.type === "VSMOV_TOGGLE_FULLSCREEN") {
        fullscreenRef.current();
        return;
      }
      if (data.type === "VSMOV_PREPARE_FULLSCREEN") {
        tauriApi.prepareWindowMotion("fullscreen");
        return;
      }
      if (data.type === "VSMOV_PLAYBACK_ERROR") {
        setPlaybackError(true);
        return;
      }
      if (data.type === "VSMOV_DRAG_MINI" && isMiniPlayer) {
        void getCurrentWindow().startDragging().catch(console.error);
        return;
      }
      if (data.type === "VSMOV_MEDIA_SETTINGS") {
        const { volume, muted, rate } = data;
        if (typeof volume !== "number" || !Number.isFinite(volume) || volume < 0 || volume > 1 || typeof muted !== "boolean" || typeof rate !== "number" || !Number.isFinite(rate) || rate < 0.25 || rate > 4) return;
        const previous = getWorkspace("player.media", DEFAULT_MEDIA);
        if (volume !== previous.volume || muted !== previous.muted || rate !== previous.rate) setWorkspace("player.media", {volume, muted, rate});
        return;
      }

      if (data.type === "VSMOV_TOGGLE_MINI_PLAYER") {
        toggleMiniPlayerRef.current();
        return;
      }

      if (data.type === "VSMOV_IFRAME_READY") {
        sendSeekIfPending();
        sendMediaSettings();
        return;
      }

      if (data.type === "VSMOV_PAUSE_STATE" && e.source === iframeRef.current?.contentWindow) {
        setPausedEmbed(data.paused === true ? activeEpisode.link_embed : null);
        return;
      }

      if (data.type === "VSMOV_PROGRESS") {
        const currentTime = Number(data.currentTime);
        const duration = Number(data.duration) || 0;
        const paused = Boolean(data.paused);
        const ended = Boolean(data.ended);
        if (!Number.isFinite(currentTime) || currentTime < 0) return;

        // Guard against initial 0-2s ticks overwriting a pending resume bookmark
        const pending = pendingResumeRef.current;
        if (pending !== null) {
          const elapsedSinceStart = Date.now() - resumeStartedAtRef.current;
          if (Math.abs(currentTime - pending) <= 5) {
            pendingResumeRef.current = null;
          } else if (currentTime < 3 && elapsedSinceStart < 8000) {
            sendSeekIfPending();
            return;
          } else if (elapsedSinceStart >= 8000) {
            pendingResumeRef.current = null;
          }
        }

        if (!localProgressMapRef.current[session.movie.slug]) {
          localProgressMapRef.current[session.movie.slug] = {};
        }
        localProgressMapRef.current[session.movie.slug][activeEpisode.slug] = {
          position_secs: currentTime,
          duration_secs: duration,
          server_name: activeServer.server_name,
          updated_at: Math.floor(Date.now() / 1000),
        };

        latestProgressRef.current = {
          slug: session.movie.slug,
          episodeSlug: activeEpisode.slug,
          serverName: activeServer.server_name,
          currentTime,
          duration,
        };

        const now = Date.now();
        const jumped = Math.abs(currentTime - lastSavedSecsRef.current) >= 10;
        const intervalDue = now - lastSavedAtRef.current >= 5000;

        if (paused || ended || jumped || intervalDue) {
          lastSavedSecsRef.current = currentTime;
          lastSavedAtRef.current = now;
          onUpdateProgress(
            session.movie.slug,
            activeEpisode.slug,
            activeServer.server_name,
            currentTime,
            duration,
          );
        }

        if (
          autoNextEnabled && !stopAfterEpisode &&
          (ended || (duration > 60 && currentTime >= duration - 1.5))
        ) {
          triggerAutoNext();
        }
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [
    session,
    activeServer,
    activeEpisode,
    autoNextEnabled,
    stopAfterEpisode,
    isMiniPlayer,
    sendMediaSettings,
    sendSeekIfPending,
    onUpdateProgress,
    triggerAutoNext,
  ]);

  // Listen to Rust OS-level cursor movement while player is open
  useEffect(() => {
    if (!session) {
      clearHideTimer();
      return;
    }

    handlePointerActivity();

    let cancelled = false;
    let unlisten: (() => void) | null = null;

    listen<boolean>("player-pointer-activity", ({ payload: inside }) => {
      if (cancelled) return;
      setPointerInside(inside);
      if (inside) {
        handlePointerActivity();
      } else {
        barHoveredRef.current = false;
        scheduleHideBar();
      }
    })
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});

    tauriApi.setPlayerPointerTracking(true).catch(() => {});

    return () => {
      cancelled = true;
      clearHideTimer();
      if (unlisten) unlisten();
      tauriApi.setPlayerPointerTracking(false).catch(() => {});
    };
  }, [session, handlePointerActivity, clearHideTimer, scheduleHideBar]);

  useEffect(() => {
    if (!session) return;
    if (sidePanelVisible) {
      clearHideTimer();
      setControlsVisible(true);
    } else {
      scheduleHideBar();
    }
  }, [session, sidePanelVisible, clearHideTimer, scheduleHideBar]);

  useEffect(() => {
    if (isMiniPlayer || !session) setNetworkOpen(false);
  }, [isMiniPlayer, session]);

  const toggleFullscreen = useCallback(async () => {
    if (transitionRef.current) return;
    transitionRef.current = true;
    try {
      const applied = await tauriApi.setPlayerFullscreen(!isFullscreen);
      setIsFullscreen(applied);
      if (applied) setIsMiniPlayer(false);
    } catch (error) {
      console.error(error);
    } finally {
      transitionRef.current = false;
    }
  }, [isFullscreen]);
  fullscreenRef.current = toggleFullscreen;

  const handleClose = useCallback(async () => {
    flushLatestProgress();
    clearHideTimer();
    tauriApi.setPlayerPointerTracking(false).catch(() => {});
    if (isMiniPlayer) {
      try {
        await tauriApi.setMiniPlayerMode(false);
      } catch {
        // Ignore
      }
      setIsMiniPlayer(false);
    }
    if (isFullscreen) {
      try {
        await tauriApi.setPlayerFullscreen(false);
      } catch {
        // Ignore
      }
      setIsFullscreen(false);
    }
    onClose();
  }, [flushLatestProgress, clearHideTimer, isMiniPlayer, isFullscreen, onClose]);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    window.requestAnimationFrame(() => drawerButton.current?.focus({preventScroll:true}));
  }, []);

  const closeNetwork = () => {
    setNetworkOpen(false);
    window.requestAnimationFrame(() => networkButton.current?.focus({ preventScroll: true }));
  };

  useEffect(() => {
    if (drawerOpen) drawerClose.current?.focus();
  }, [drawerOpen]);

  escapeRef.current = () => {
    if (sceneDraft) setSceneDraft(null);
    else if (showPlayerOptions) setShowPlayerOptions(false);
    else if (drawerOpen) closeDrawer();
    else if (networkVisible) closeNetwork();
    else if (isMiniPlayer) void toggleMiniPlayer();
    else if (isFullscreen) void toggleFullscreen();
    else void handleClose();
  };

  useEffect(() => {
    if (!session) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.repeat) {
        event.preventDefault();
        escapeRef.current();
      } else if (event.key === "F11" && !event.defaultPrevented) {
        event.preventDefault();
        if (!event.repeat) void toggleFullscreen();
      } else if (!sidePanelVisible && !event.defaultPrevented && !event.ctrlKey && !event.altKey && !event.metaKey &&
        !(event.target instanceof Element && event.target.closest("button, input, select, textarea, [contenteditable]"))) {
        const key = event.key.toLowerCase();
        const action = key === " " ? "toggle" : key === "m" ? "mute" : key === "arrowleft" ? "back" : key === "arrowright" ? "forward" : null;
        if (action && !event.repeat) {
          event.preventDefault();
          sendPlaybackCommand(action);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [session, sidePanelVisible, toggleFullscreen, sendPlaybackCommand]);

  if (!session || !activeServer || !activeEpisode) return null;

  const hasPrev = episodeIndex > 0;
  const movieTitle = displayTitle(lang, session.movie.name, session.movie.origin_name).primary;
  const hasNext = episodeIndex < activeServer.server_data.length - 1;
  const win = getCurrentWindow();
  const fallbackThumb = pickBackdropUrl(
    session.movie.thumb_url,
    session.movie.poster_url,
  );

  const switchServer = (nextSrvIdx: number) => {
    const nextSrv = session.movie.episodes[nextSrvIdx];
    if (!nextSrv || nextSrvIdx === serverIndex) return;
    const matchedIdx = nextSrv.server_data.findIndex(
      (ep) => ep.slug === activeEpisode.slug || ep.name.trim().toLowerCase() === activeEpisode.name.trim().toLowerCase(),
    );
    if (matchedIdx < 0) return;
    const progress = latestProgressRef.current;
    if (progress && progress.currentTime > 0) {
      const items = localProgressMapRef.current[session.movie.slug] ??= {};
      items[nextSrv.server_data[matchedIdx].slug] = {
        position_secs: progress.currentTime, duration_secs: progress.duration,
        updated_at: Math.floor(Date.now() / 1000), server_name: nextSrv.server_name,
      };
    }
    setServerIndex(nextSrvIdx);
    setEpisodeIndex(matchedIdx);
  };
  const alternativeServer = session.movie.episodes.findIndex((server, index) => index !== serverIndex &&
    server.server_data.some((episode) => episode.slug === activeEpisode.slug || episode.name.trim().toLowerCase() === activeEpisode.name.trim().toLowerCase()));

  const handleSwitchSeason = async (targetSlug: string) => {
    if (targetSlug === session.movie.slug || switchingSeason) return;
    setSwitchingSeason(true);
    try {
      flushLatestProgress();
      const nextMovie = await tauriApi.getMovieDetail(targetSlug);
      if (nextMovie.episodes.length > 0) {
        onSwitchMovie(nextMovie, 0, 0);
      }
    } finally {
      setSwitchingSeason(false);
    }
  };

  const getEpSavedProgress = (epSlug: string): EpisodeProgress | null => {
    const localEp =
      localProgressMapRef.current[session.movie.slug]?.[epSlug];
    if (localEp) return localEp;
    if (savedHistory?.slug === session.movie.slug) {
      const fromMap = savedHistory.episodes?.[epSlug];
      if (fromMap) return fromMap;
      if (savedHistory.episode_slug === epSlug) {
        return {
          position_secs: savedHistory.position_secs,
          duration_secs: savedHistory.duration_secs,
          server_name: savedHistory.server_name,
          updated_at: savedHistory.updated_at,
        };
      }
    }
    return null;
  };

  return (
    <div
      onMouseMove={handlePointerActivity}
      className="fixed inset-0 z-50 bg-black select-none"
    >
      {isMiniPlayer && MINI_CORNERS.map(([direction, style]) => (
        <div key={direction} aria-hidden="true" className={`absolute w-2 h-2 z-30 ${style}`} onPointerDown={(event) => {
          if (event.button === 0) void getCurrentWindow().startResizeDragging(direction).catch(console.error);
        }} />
      ))}
      {/* Floating Frosted-Glass Cinematic Overlay Bar (compact in Mini-Player mode) */}
      {isMiniPlayer ? (
        <div
          data-tauri-drag-region
          inert={hideMiniControls}
          onMouseEnter={() => {
            barHoveredRef.current = true;
            clearHideTimer();
            setControlsVisible(true);
          }}
          onMouseLeave={() => {
            barHoveredRef.current = false;
            scheduleHideBar();
          }}
          className={`fixed top-2 left-2 right-2 z-30 px-2.5 py-1.5 rounded-xl bg-[#141218]/85 backdrop-blur-md border border-white/15 shadow-lg flex items-center justify-between gap-2 transition-all duration-200 ${
            (miniPaused ? !hideMiniControls : controlsVisible)
              ? "opacity-100 translate-y-0 pointer-events-auto"
              : "opacity-0 -translate-y-2 pointer-events-none"
          }`}
        >
          <div data-tauri-drag-region="deep" className="min-w-0 flex-1 self-stretch flex items-center cursor-grab active:cursor-grabbing">
            <p className="text-xs font-bold text-white truncate">
              {movieTitle} ·{" "}
              {episodeLabel(lang, activeEpisode.name)}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {hasNext && (
              <button
                type="button"
                onClick={() =>
                  setEpisodeIndex((i) =>
                    Math.min(activeServer.server_data.length - 1, i + 1),
                  )
                }
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                title={t("player.nextTitle")}
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
            <button type="button" className="p-2 rounded-lg glass-pill" title={lang === "vi" ? "Lưu cảnh và tùy chọn phát" : "Save scene and playback options"} onClick={() => setShowPlayerOptions((value) => !value)}><BookmarkPlus className="w-4 h-4" /></button>
            <button type="button" className="p-2 rounded-lg glass-pill" aria-pressed={pinned} title={lang === "vi" ? "Luôn nổi" : "Always on top"} onClick={() => {
              void getCurrentWindow().setAlwaysOnTop(!pinned).then(() => setPinned(!pinned)).catch(console.error);
            }}><Pin className="w-4 h-4" /></button>
            <button
              type="button"
              onClick={() => getCurrentWindow().minimize().catch(() => {})}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              title={t("player.minimizeToTaskbar")}
              aria-label={t("player.minimizeToTaskbar")}
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onPointerEnter={() => tauriApi.prepareWindowMotion("mini")}
              onPointerDown={() => tauriApi.prepareWindowMotion("mini")}
              onClick={toggleMiniPlayer}
              className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer"
              title={t("player.expandMini")}
            >
              <Maximize className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-[#E50914] text-white cursor-pointer"
              title={t("player.closePlayer")}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <div
          data-tauri-drag-region={!isFullscreen ? true : undefined}
          onMouseEnter={() => {
            barHoveredRef.current = true;
            clearHideTimer();
            setControlsVisible(true);
          }}
          onMouseLeave={() => {
            barHoveredRef.current = false;
            scheduleHideBar();
          }}
          className={`fixed top-3 left-4 right-4 z-30 px-4 py-2.5 rounded-2xl bg-[#141218]/82 backdrop-blur-md border border-white/[0.12] shadow-[0_14px_42px_rgba(0,0,0,0.65)] flex items-center justify-between gap-4 transition-all duration-300 ${
            controlsVisible || sidePanelVisible
              ? "opacity-100 translate-y-0 pointer-events-auto"
              : "opacity-0 -translate-y-3 pointer-events-none"
          }`}
        >
        <div
          data-tauri-drag-region={!isFullscreen ? true : undefined}
          className="flex items-center gap-3 min-w-0"
        >
          <button
            type="button"
            onClick={handleClose}
            title={t("common.back") + " (Esc)"}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-sm font-medium transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            {t("common.back")}
          </button>

          <div
            data-tauri-drag-region={!isFullscreen ? true : undefined}
            className="min-w-0"
          >
            <h2 className="text-sm sm:text-base font-bold text-white truncate">
              {movieTitle}
            </h2>
            <p className="text-xs text-neutral-300 truncate">
              {activeServer.server_name} ·{" "}
              {episodeLabel(lang, activeEpisode.name)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Auto-Next Toggle */}
          <button
            type="button"
            onClick={() => { setAutoNextEnabled((v) => !v); setAutoNextPlan(null); }}
            className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer border ${
              autoNextEnabled
                ? "bg-[#E50914]/20 border-[#E50914]/45 text-white"
                : "bg-white/10 border-transparent text-neutral-400 hover:text-white"
            }`}
            title={t("player.autoNextTitle")}
          >
            <SkipForward className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">{t("player.autoNext")}</span>
          </button>

          {/* Prev / Next Episode */}
          <button
            type="button"
            disabled={!hasPrev}
            onClick={() => setEpisodeIndex((i) => Math.max(0, i - 1))}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-35 disabled:pointer-events-none text-xs font-medium text-white cursor-pointer"
            title={t("player.prevTitle")}
          >
            <ChevronLeft className="w-4 h-4" />
            <span className="hidden sm:inline">{t("player.prev")}</span>
          </button>

          <button
            type="button"
            disabled={!hasNext}
            onClick={() =>
              setEpisodeIndex((i) =>
                Math.min(activeServer.server_data.length - 1, i + 1),
              )
            }
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-35 disabled:pointer-events-none text-xs font-medium text-white cursor-pointer"
            title={t("player.nextTitle")}
          >
            <span className="hidden sm:inline">{t("player.next")}</span>
            <ChevronRight className="w-4 h-4" />
          </button>

          {/* Server Switcher */}
          {session.movie.episodes.length > 1 && (
            <div className="hidden xl:flex items-center gap-1 bg-white/10 rounded-lg p-0.5">
              <Server className="w-3.5 h-3.5 text-neutral-300 ml-2 mr-1" />
              {session.movie.episodes.map((srv, idx) => (
                <button
                  key={srv.server_name + idx}
                  type="button"
                  onClick={() => switchServer(idx)}
                  className={`px-2.5 py-1 rounded text-xs font-semibold transition-colors cursor-pointer ${
                    idx === serverIndex
                      ? "bg-[#E50914] text-white"
                      : "text-neutral-300 hover:text-white"
                  }`}
                >
                  {srv.server_name}
                </button>
              ))}
            </div>
          )}

          {/* Episode Drawer Toggle */}
          <button
            type="button"
            ref={drawerButton}
            aria-expanded={drawerOpen}
            onClick={() => {
              if (drawerOpen) closeDrawer();
              else {
                setNetworkOpen(false);
                setDrawerOpen(true);
              }
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              drawerOpen
                ? "bg-[#E50914] text-white"
                : "bg-white/15 hover:bg-white/25 text-white"
            }`}
          >
            <ListVideo className="w-4 h-4" />
            <span className="hidden sm:inline">{t("player.episodeList")}</span>
          </button>

          <button type="button" ref={networkButton} aria-expanded={networkVisible}
            title={lang === "vi" ? "Bảng Mạng" : "Network panel"}
            aria-label={lang === "vi" ? "Bảng Mạng" : "Network panel"}
            className="inline-flex items-center gap-1.5 rounded-lg glass-pill px-2.5 py-2 text-xs font-semibold aria-expanded:bg-[#692932]"
            onClick={() => {
              if (networkVisible) closeNetwork();
              else {
                setDrawerOpen(false);
                setShowPlayerOptions(false);
                setNetworkOpen(true);
              }
            }}>
            <Activity className="size-4" />
            <span className="hidden lg:inline">{lang === "vi" ? "Mạng" : "Network"}</span>
          </button>

          {/* Mini-Player (PiP with real subtitles) Toggle */}
          <button type="button" className="p-2 rounded-lg glass-pill" title={lang === "vi" ? "Lưu cảnh và tùy chọn phát" : "Save scene and playback options"} onClick={() => setShowPlayerOptions((value) => !value)}><BookmarkPlus className="w-4 h-4" /></button>
          <button
            type="button"
            onPointerEnter={() => tauriApi.prepareWindowMotion("mini")}
            onPointerDown={() => tauriApi.prepareWindowMotion("mini")}
            onClick={toggleMiniPlayer}
            className="p-2 rounded-lg bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
            title={t("player.miniPlayerTitle")}
          >
            <PictureInPicture2 className="w-4 h-4" />
          </button>

          {/* Fullscreen Toggle */}
          <button
            type="button"
            onPointerEnter={() => tauriApi.prepareWindowMotion("fullscreen")}
            onPointerDown={() => tauriApi.prepareWindowMotion("fullscreen")}
            onClick={toggleFullscreen}
            className="p-2 rounded-lg bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
            title={t("player.fullscreenTitle")}
            aria-pressed={isFullscreen}
          >
            {isFullscreen ? (
              <Minimize className="w-4 h-4" />
            ) : (
              <Maximize className="w-4 h-4" />
            )}
          </button>

          {/* Windows Controls in Windowed Mode */}
          {!isFullscreen && (
            <div className="flex items-center ml-1 pl-2 border-l border-white/15">
              <button
                type="button"
                onClick={() => win.minimize().catch(() => {})}
                className="w-8 h-8 flex items-center justify-center text-neutral-300 hover:text-white hover:bg-white/15 rounded-lg transition-colors cursor-pointer"
                title={t("titlebar.minimize")}
              >
                <Minus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onPointerEnter={() => tauriApi.prepareWindowMotion("maximize")}
                onPointerDown={() => tauriApi.prepareWindowMotion("maximize")}
                onClick={() => void tauriApi.toggleAnimatedMaximize().catch(console.error)}
                className="w-8 h-8 flex items-center justify-center text-neutral-300 hover:text-white hover:bg-white/15 rounded-lg transition-colors cursor-pointer"
                title={isMaximized ? t("titlebar.restore") : t("titlebar.maximize")}
              >
                {isMaximized ? (
                  <Copy className="w-3.5 h-3.5" />
                ) : (
                  <Square className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => win.close().catch(() => {})}
                className="w-8 h-8 flex items-center justify-center text-neutral-300 hover:text-white hover:bg-[#E50914] rounded-lg transition-colors cursor-pointer"
                title={t("titlebar.close")}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
        </div>
      )}

      {showPlayerOptions && !hideMiniControls && (
        <div className="fixed top-14 right-3 z-40 glass-panel rounded-xl p-3 flex flex-col gap-2 text-sm min-w-48">
          <button type="button" aria-pressed={autoNextEnabled} onClick={() => { setAutoNextEnabled(!autoNextEnabled); setAutoNextPlan(null); }}>
            {t("player.autoNext")}: {autoNextEnabled ? "✓" : "○"}
          </button>
          <label className="flex items-center justify-between gap-2">
            {lang === "vi" ? "Tốc độ" : "Speed"}
            <select className="rounded bg-neutral-900 px-2 py-1" value={media.rate} onChange={(event) => {
              setMedia({ ...media, rate: Number(event.target.value) });
              sendMediaSettings();
            }}>
              {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
            </select>
          </label>
          <button type="button" aria-pressed={stopAfterEpisode} onClick={() => {
            setStopAfterEpisode(!stopAfterEpisode); setAutoNextPlan(null); setShowPlayerOptions(false);
          }}>{stopAfterEpisode ? "✓ " : ""}{lang === "vi" ? "Dừng sau tập này" : "Stop after this episode"}</button>
          <button type="button" onClick={() => {
            setSceneDraft({time: latestProgressRef.current?.currentTime ?? 0, note:""}); setShowPlayerOptions(false);
          }}>{lang === "vi" ? "Lưu cảnh hiện tại" : "Save current scene"}</button>
        </div>
      )}
      {sceneDraft && !hideMiniControls && (
        <form className="fixed top-14 right-3 z-40 glass-panel rounded-xl p-3 space-y-2 text-sm" onSubmit={(event) => {
          event.preventDefault();
          onSaveScene({id:crypto.randomUUID(), movieSlug:session.movie.slug, episodeSlug:activeEpisode.slug,
            episodeName:activeEpisode.name, serverName:activeServer.server_name, time:sceneDraft.time, note:sceneDraft.note.trim()});
          setSceneDraft(null);
        }}>
          <p>{formatTimestamp(sceneDraft.time)}</p>
          <input autoFocus maxLength={160} className="rounded bg-white/10 p-2" value={sceneDraft.note}
            placeholder={lang === "vi" ? "Ghi chú (tùy chọn)" : "Optional note"}
            onChange={(event) => setSceneDraft({...sceneDraft,note:event.target.value})} />
          <div className="flex justify-end gap-3"><button type="button" onClick={() => setSceneDraft(null)}>{t("common.cancel")}</button><button type="submit">{lang === "vi" ? "Lưu cảnh" : "Save scene"}</button></div>
        </form>
      )}
      {/* Subtle Resume Timestamp Toast */}
      {resumeBanner && !hideMiniControls && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-30 px-4 py-1.5 rounded-full glass-panel text-xs font-semibold text-white pointer-events-none">
          {resumeBanner}
        </div>
      )}

      {/* Auto-Next Countdown Card */}
      {autoNextPlan && !hideMiniControls && (
        <div className="fixed bottom-16 right-6 z-40 w-80 rounded-2xl glass-panel p-4 space-y-3 border border-white/20">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#f97316]">
                {autoNextPlan.kind === "season"
                  ? t("player.nextSeasonLabel")
                  : t("player.nextEpLabel")}
              </p>
              <p className="text-sm font-bold text-white mt-0.5 line-clamp-1">
                {autoNextPlan.label}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAutoNextPlan(null)}
              className="p-1 rounded-full hover:bg-white/10 text-neutral-400 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (autoNextPlan.kind === "episode") {
                  setEpisodeIndex(autoNextPlan.nextIndex);
                } else {
                  onSwitchMovie(autoNextPlan.nextMovie, 0, 0);
                }
                setAutoNextPlan(null);
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-gradient-to-r from-[#E50914] to-[#f97316] text-white text-xs font-bold cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-white" />
              {t("player.playImmediate", { sec: autoNextPlan.secondsLeft })}
            </button>
            <button
              type="button"
              onClick={() => setAutoNextPlan(null)}
              className="px-3 py-2 rounded-xl glass-pill text-xs font-semibold text-neutral-200 cursor-pointer"
            >
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}

      {/* Full-bleed Embedded Video Iframe */}
      {playbackError && <div role="status" className="absolute bottom-14 z-40 left-1/2 -translate-x-1/2 w-max max-w-[90%] glass-panel rounded-xl p-3 text-sm">
        <p className="mb-2">{lang === "vi" ? "Nguồn phát gặp lỗi" : "Playback source failed"}</p>
        <div className="flex gap-2 flex-wrap">
          <button type="button" className="glass-pill rounded-lg px-3 py-2" onClick={() => {
            pendingResumeRef.current = latestProgressRef.current?.currentTime ?? pendingResumeRef.current;
            resumeStartedAtRef.current = Date.now();
            setPlaybackError(false);
            setSourceAttempt((attempt) => attempt + 1);
          }}>{t("common.retry")}</button>
          {alternativeServer >= 0 && <button type="button" className="glass-pill rounded-lg px-3 py-2" onClick={() => switchServer(alternativeServer)}>
            {lang === "vi" ? "Thử nguồn khác" : "Try another source"}
          </button>}
        </div>
      </div>}
      <div className="flex h-full w-full bg-black">
        <div className="relative h-full min-w-0 flex-1">
        <iframe
          ref={iframeRef}
          key={`${activeEpisode.link_embed}:${sourceAttempt}`}
          src={activeEpisode.link_embed}
          onLoad={() => {
            sendSeekIfPending();
            syncEmbedControls();
            sendMediaSettings();
          }}
          title={`${movieTitle} - ${episodeLabel(lang, activeEpisode.name)}`}
          className="w-full h-full border-0"
          referrerPolicy="no-referrer"
          allow="autoplay; encrypted-media; picture-in-picture"
        />
        </div>
        {networkVisible && <NetworkPanel captureError={captureError} onClose={closeNetwork} />}
      </div>

      {/* Slide-over Episode & Server Drawer with Thumbnail Previews (matching reference Image 9) */}
      {drawerOpen && (
        <aside className="fixed top-3 right-4 bottom-4 z-40 w-84 sm:w-[400px] rounded-2xl bg-[#141218]/92 backdrop-blur-2xl border border-white/[0.12] flex flex-col pt-5 pb-4 px-5 shadow-[0_24px_70px_rgba(0,0,0,0.8)]">
          <div className="flex items-start justify-between gap-2 mb-3">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-white truncate">
                {movieTitle}
              </h3>
              <p className="text-xs text-neutral-400 mt-0.5">
                {episodeLabel(lang, activeEpisode.name)}{" "}
                · {activeServer.server_name}
              </p>
            </div>
            <button
              type="button"
              ref={drawerClose}
              onClick={closeDrawer}
              className="p-1.5 rounded-full hover:bg-white/10 text-neutral-300 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Season Switcher inside Drawer */}
          {seasons.length > 1 && (
            <div className="flex items-center gap-2 mb-3">
              <Layers className="w-3.5 h-3.5 text-[#f97316] shrink-0" />
              <GlassSelect
                disabled={switchingSeason}
                value={session.movie.slug}
                onChange={handleSwitchSeason}
                className="flex-1"
                menuClassName="w-full"
                options={seasons.map((s) => ({
                  value: s.slug,
                  label: s.season_number
                    ? `${t("detail.season", { num: s.season_number })}${s.year ? ` (${s.year})` : ""}`
                    : s.name,
                }))}
              />
            </div>
          )}

          {/* Server Tabs */}
          {session.movie.episodes.length > 1 && (
            <div className="flex flex-wrap gap-1.5 mb-3">
              {session.movie.episodes.map((srv, idx) => (
                <button
                  key={srv.server_name + idx}
                  type="button"
                  onClick={() => switchServer(idx)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                    idx === serverIndex
                      ? "bg-[#E50914] text-white"
                      : "bg-white/10 text-neutral-300 hover:bg-white/20"
                  }`}
                >
                  {srv.server_name}
                </button>
              ))}
            </div>
          )}

          {/* Vertical Episode Preview List */}
          <div className="flex-1 overflow-y-auto space-y-2 pr-1">
            {activeServer.server_data.map((ep, idx) => {
              const epNum = parseEpisodeNumber(ep.name, idx);
              const meta = thumbnailByNum[epNum];
              const thumbSrc = meta?.image_url || fallbackThumb;
              const prog = getEpSavedProgress(ep.slug);
              const isCurrent = idx === episodeIndex;
              const pct =
                prog && prog.duration_secs > 0 && prog.position_secs > 0
                  ? Math.min(
                      100,
                      Math.round(
                        (prog.position_secs / prog.duration_secs) * 100,
                      ),
                    )
                  : 0;
              const epLabel =
                episodeLabel(lang, ep.name);

              return (
                <button
                  key={ep.slug + idx}
                  type="button"
                  onClick={() => {
                    setEpisodeIndex(idx);
                    setDrawerOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 p-2 rounded-xl text-left transition-colors cursor-pointer border ${
                    isCurrent
                      ? "bg-white/[0.1] border-[#f59e0b]/70"
                      : "bg-white/[0.03] border-white/[0.06] hover:bg-white/[0.08]"
                  }`}
                >
                  {/* 16:9 Preview Thumbnail */}
                  <div className="relative w-28 aspect-video rounded-lg overflow-hidden bg-[#1e1a24] shrink-0">
                    {thumbSrc ? (
                      <CatalogImage
                        src={thumbSrc}
                        fallbackSrc={fallbackThumb}
                        alt={epLabel}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-neutral-600">
                        <Film className="w-5 h-5" />
                      </div>
                    )}
                    {isCurrent && (
                      <span className="absolute inset-0 bg-black/35 flex items-center justify-center">
                        <Play className="w-5 h-5 text-amber-300 fill-amber-300" />
                      </span>
                    )}
                  </div>

                  {/* Episode Label, Title & Progress Bar */}
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-bold truncate ${
                          isCurrent ? "text-amber-300" : "text-white"
                        }`}
                      >
                        {epLabel}
                      </span>
                      {prog && prog.position_secs > 5 && (
                        <span className="text-[10px] text-neutral-400 shrink-0">
                          {formatTimestamp(prog.position_secs)}
                        </span>
                      )}
                    </div>
                    {meta?.title && (
                      <p className="text-[11px] text-neutral-400 truncate">
                        {meta.title}
                      </p>
                    )}
                    {pct > 0 && (
                      <div className="h-1 w-full rounded-full bg-white/20 overflow-hidden">
                        <div
                          className="h-full bg-[#f59e0b]"
                          style={{ width: `${Math.max(4, pct)}%` }}
                        />
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </aside>
      )}
    </div>
  );
}
