import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Copy,
  Film,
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
import { GlassSelect } from "./GlassSelect";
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
  WatchHistoryEntry,
} from "../types/movie";

interface VideoPlayerModalProps {
  session: PlayerSession | null;
  savedHistory?: WatchHistoryEntry;
  seasons: SeasonItem[];
  episodeThumbnails: EpisodeMeta[];
  onClose: () => void;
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

export function VideoPlayerModal({
  session,
  savedHistory,
  seasons,
  episodeThumbnails,
  onClose,
  onSwitchMovie,
  onRecordHistory,
  onUpdateProgress,
}: VideoPlayerModalProps) {
  const [serverIndex, setServerIndex] = useState(0);
  const [episodeIndex, setEpisodeIndex] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isMiniPlayer, setIsMiniPlayer] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [resumeBanner, setResumeBanner] = useState<string | null>(null);
  const [autoNextEnabled, setAutoNextEnabled] = useState(true);
  const [autoNextPlan, setAutoNextPlan] = useState<AutoNextPlan | null>(null);
  const [switchingSeason, setSwitchingSeason] = useState(false);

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
    if (drawerOpen || barHoveredRef.current) return;
    idleTimerRef.current = window.setTimeout(() => {
      if (!barHoveredRef.current) {
        setControlsVisible(false);
      }
    }, 3000);
  }, [clearHideTimer, drawerOpen]);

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
  }, [session]);

  const activeServer = session?.movie.episodes[serverIndex];
  const activeEpisode = activeServer?.server_data[episodeIndex];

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
    if (target === null || target <= 5) return;
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage({ type: "VSMOV_SEEK", time: target }, "*");
    } catch {
      // Ignore postMessage failure
    }
    if (!resumeBannerShownRef.current) {
      resumeBannerShownRef.current = true;
      const msg = `Tiếp tục từ ${formatTimestamp(target)}`;
      setResumeBanner(msg);
      window.setTimeout(() => {
        setResumeBanner((cur) => (cur === msg ? null : cur));
      }, 3200);
    }
  }, []);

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

    const shouldResume =
      savedPos > 5 && (savedDur <= 0 || savedPos < savedDur - 15);

    pendingResumeRef.current = shouldResume ? savedPos : null;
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
        nextEp.name.toLowerCase().startsWith("tập") ||
        nextEp.name.toLowerCase() === "full"
          ? nextEp.name
          : `Tập ${nextEp.name}`;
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
          if (nextMovie.episodes.length === 0) return;
          const seasonTitle = nextSeasonItem.season_number
            ? `Phần ${nextSeasonItem.season_number} · Tập 1`
            : `${nextMovie.name} · Tập 1`;
          setAutoNextPlan({
            kind: "season",
            label: seasonTitle,
            nextMovie,
            secondsLeft: 5,
          });
        })
        .catch(() => {});
    }
  }, [session, activeServer, activeEpisode, episodeIndex, nextSeasonItem]);

  // Countdown tick for Auto-Next Episode / Auto-Next Season
  useEffect(() => {
    if (!autoNextPlan) return;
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
  }, [autoNextPlan, onSwitchMovie]);

  const toggleMiniPlayerRef = useRef<() => void>(() => {});

  const toggleMiniPlayer = useCallback(async () => {
    const next = !isMiniPlayer;
    try {
      if (next) {
        setDrawerOpen(false);
        setIsFullscreen(false);
      }
      const applied = await tauriApi.setMiniPlayerMode(next);
      setIsMiniPlayer(applied);
    } catch {
      // Ignore if window call fails
    }
  }, [isMiniPlayer]);

  toggleMiniPlayerRef.current = toggleMiniPlayer;

  // Listen to bridge messages from embed iframe (VSMOV_IFRAME_READY / VSMOV_PROGRESS / VSMOV_TOGGLE_MINI_PLAYER)
  useEffect(() => {
    if (!session || !activeServer || !activeEpisode) return;

    const onMessage = (e: MessageEvent) => {
      const data = e.data;
      if (!data || typeof data !== "object") return;

      if (data.type === "VSMOV_TOGGLE_MINI_PLAYER") {
        toggleMiniPlayerRef.current();
        return;
      }

      if (data.type === "VSMOV_IFRAME_READY") {
        sendSeekIfPending();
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
          autoNextEnabled &&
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

    listen("player-pointer-move", () => {
      if (!cancelled) handlePointerActivity();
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
  }, [session, handlePointerActivity, clearHideTimer]);

  useEffect(() => {
    if (!session) return;
    if (drawerOpen) {
      clearHideTimer();
      setControlsVisible(true);
    } else {
      scheduleHideBar();
    }
  }, [session, drawerOpen, clearHideTimer, scheduleHideBar]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (isMiniPlayer) {
        await tauriApi.setMiniPlayerMode(false);
        setIsMiniPlayer(false);
      }
      const win = getCurrentWindow();
      const next = !isFullscreen;
      await win.setFullscreen(next);
      setIsFullscreen(next);
    } catch {
      // Ignore if window handle is unavailable
    }
  }, [isFullscreen, isMiniPlayer]);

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
        await getCurrentWindow().setFullscreen(false);
      } catch {
        // Ignore
      }
      setIsFullscreen(false);
    }
    onClose();
  }, [flushLatestProgress, clearHideTimer, isMiniPlayer, isFullscreen, onClose]);

  useEffect(() => {
    if (!session) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (isMiniPlayer) {
          toggleMiniPlayer();
        } else if (isFullscreen) {
          toggleFullscreen();
        } else if (drawerOpen) {
          setDrawerOpen(false);
        } else {
          handleClose();
        }
      } else if (e.key === "F11") {
        e.preventDefault();
        toggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [session, isMiniPlayer, isFullscreen, drawerOpen, toggleMiniPlayer, toggleFullscreen, handleClose]);

  if (!session || !activeServer || !activeEpisode) return null;

  const hasPrev = episodeIndex > 0;
  const hasNext = episodeIndex < activeServer.server_data.length - 1;
  const win = getCurrentWindow();
  const fallbackThumb = pickBackdropUrl(
    session.movie.thumb_url,
    session.movie.poster_url,
  );

  const switchServer = (nextSrvIdx: number) => {
    const nextSrv = session.movie.episodes[nextSrvIdx];
    if (!nextSrv) return;
    const matchedIdx = nextSrv.server_data.findIndex(
      (ep) => ep.slug === activeEpisode.slug,
    );
    setServerIndex(nextSrvIdx);
    setEpisodeIndex(matchedIdx >= 0 ? matchedIdx : 0);
  };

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
      {/* Floating Frosted-Glass Cinematic Overlay Bar (compact in Mini-Player mode) */}
      {isMiniPlayer ? (
        <div
          data-tauri-drag-region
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
            controlsVisible
              ? "opacity-100 translate-y-0 pointer-events-auto"
              : "opacity-0 -translate-y-2 pointer-events-none"
          }`}
        >
          <div data-tauri-drag-region className="min-w-0 flex-1">
            <p className="text-xs font-bold text-white truncate">
              {session.movie.name} ·{" "}
              {activeEpisode.name.toLowerCase().startsWith("tập") ||
              activeEpisode.name.toLowerCase() === "full"
                ? activeEpisode.name
                : `Tập ${activeEpisode.name}`}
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
                title="Tập tiếp theo"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => getCurrentWindow().minimize().catch(() => {})}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              title="Thu nhỏ xuống thanh tác vụ"
              aria-label="Thu nhỏ xuống thanh tác vụ"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={toggleMiniPlayer}
              className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer"
              title="Mở rộng về cửa sổ thường"
            >
              <Maximize className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-[#E50914] text-white cursor-pointer"
              title="Đóng trình phát"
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
            controlsVisible || drawerOpen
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-sm font-medium transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            Quay lại
          </button>

          <div
            data-tauri-drag-region={!isFullscreen ? true : undefined}
            className="min-w-0"
          >
            <h2 className="text-sm sm:text-base font-bold text-white truncate">
              {session.movie.name}
            </h2>
            <p className="text-xs text-neutral-300 truncate">
              {activeServer.server_name} ·{" "}
              {activeEpisode.name.toLowerCase().startsWith("tập") ||
              activeEpisode.name.toLowerCase() === "full"
                ? activeEpisode.name
                : `Tập ${activeEpisode.name}`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Auto-Next Toggle */}
          <button
            type="button"
            onClick={() => setAutoNextEnabled((v) => !v)}
            className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer border ${
              autoNextEnabled
                ? "bg-[#E50914]/20 border-[#E50914]/45 text-white"
                : "bg-white/10 border-transparent text-neutral-400 hover:text-white"
            }`}
            title="Tự động chuyển tập / phần tiếp theo"
          >
            <SkipForward className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Tự chuyển tập</span>
          </button>

          {/* Prev / Next Episode */}
          <button
            type="button"
            disabled={!hasPrev}
            onClick={() => setEpisodeIndex((i) => Math.max(0, i - 1))}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-35 disabled:pointer-events-none text-xs font-medium text-white cursor-pointer"
            title="Tập trước"
          >
            <ChevronLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Trước</span>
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
            title="Tập tiếp theo"
          >
            <span className="hidden sm:inline">Tiếp</span>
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
            onClick={() => setDrawerOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              drawerOpen
                ? "bg-[#E50914] text-white"
                : "bg-white/15 hover:bg-white/25 text-white"
            }`}
          >
            <ListVideo className="w-4 h-4" />
            <span className="hidden sm:inline">Danh sách tập</span>
          </button>

          {/* Mini-Player (PiP with real subtitles) Toggle */}
          <button
            type="button"
            onClick={toggleMiniPlayer}
            className="p-2 rounded-lg bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
            title="Cửa sổ nhỏ luôn nổi (giữ nguyên phụ đề)"
          >
            <PictureInPicture2 className="w-4 h-4" />
          </button>

          {/* Fullscreen Toggle */}
          <button
            type="button"
            onClick={toggleFullscreen}
            className="p-2 rounded-lg bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
            title="Toàn màn hình (F11)"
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
                title="Thu nhỏ"
              >
                <Minus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => win.toggleMaximize().catch(() => {})}
                className="w-8 h-8 flex items-center justify-center text-neutral-300 hover:text-white hover:bg-white/15 rounded-lg transition-colors cursor-pointer"
                title={isMaximized ? "Khôi phục" : "Phóng to"}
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
                title="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
        </div>
      )}

      {/* Subtle Resume Timestamp Toast */}
      {resumeBanner && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-30 px-4 py-1.5 rounded-full glass-panel text-xs font-semibold text-white pointer-events-none">
          {resumeBanner}
        </div>
      )}

      {/* Auto-Next Countdown Card */}
      {autoNextPlan && (
        <div className="fixed bottom-16 right-6 z-40 w-80 rounded-2xl glass-panel p-4 space-y-3 border border-white/20">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#f97316]">
                {autoNextPlan.kind === "season"
                  ? "Phần tiếp theo"
                  : "Tập tiếp theo"}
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
              Phát ngay ({autoNextPlan.secondsLeft}s)
            </button>
            <button
              type="button"
              onClick={() => setAutoNextPlan(null)}
              className="px-3 py-2 rounded-xl glass-pill text-xs font-semibold text-neutral-200 cursor-pointer"
            >
              Hủy
            </button>
          </div>
        </div>
      )}

      {/* Full-bleed Embedded Video Iframe */}
      <div className="w-full h-full bg-black relative">
        <iframe
          ref={iframeRef}
          key={activeEpisode.link_embed}
          src={activeEpisode.link_embed}
          onLoad={sendSeekIfPending}
          title={`${session.movie.name} - ${activeEpisode.name}`}
          className="w-full h-full border-0"
          allowFullScreen
          referrerPolicy="no-referrer"
          allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
        />
      </div>

      {/* Slide-over Episode & Server Drawer with Thumbnail Previews (matching reference Image 9) */}
      {drawerOpen && (
        <aside className="fixed top-3 right-4 bottom-4 z-40 w-84 sm:w-[400px] rounded-2xl bg-[#141218]/92 backdrop-blur-2xl border border-white/[0.12] flex flex-col pt-5 pb-4 px-5 shadow-[0_24px_70px_rgba(0,0,0,0.8)]">
          <div className="flex items-start justify-between gap-2 mb-3">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-white truncate">
                {session.movie.name}
              </h3>
              <p className="text-xs text-neutral-400 mt-0.5">
                {activeEpisode.name.toLowerCase().startsWith("tập") ||
                activeEpisode.name.toLowerCase() === "full"
                  ? activeEpisode.name
                  : `Tập ${activeEpisode.name}`}{" "}
                · {activeServer.server_name}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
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
                    ? `Phần ${s.season_number}${s.year ? ` (${s.year})` : ""}`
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
                ep.name.toLowerCase().startsWith("tập") ||
                ep.name.toLowerCase() === "full"
                  ? ep.name
                  : `Tập ${ep.name}`;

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
                      <img
                        src={thumbSrc}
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
