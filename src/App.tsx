import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import type {
  AppPage,
  BrowseKind,
  EpisodeMeta,
  HomeSection,
  MovieDetail,
  MovieSummary,
  PlayerSession,
  SeasonItem,
  SceneBookmark,
  TaxonomiesBundle,
  UserData,
  WatchHistoryEntry,
} from "./types/movie";
import { flushWorkspace, getWorkspace, pageKey, preferredServer, setWorkspace, useWorkspace } from "./services/workspace";
import { formatTimestamp, tauriApi } from "./services/tauriApi";
import {
  I18nContext,
  displayTitle,
  episodeLabel,
  translate,
  type I18nKey,
} from "./i18n";
import { Sidebar } from "./components/Sidebar";
import { UpdateNotice } from "./components/UpdateNotice";
import { TitleBar } from "./components/TitleBar";
import { HeroBanner } from "./components/HeroBanner";
import { HomeSkeleton } from "./components/HomeSkeleton";
import { HotCarousel } from "./components/HotCarousel";
import { MovieRow } from "./components/MovieRow";
import { VideoPlayerModal } from "./components/VideoPlayerModal";
import { CatalogVisible } from "./components/CatalogImage";
import { RatingModal, type RatingTarget } from "./components/RatingModal";
import { MovieDetailPage } from "./pages/MovieDetailPage";
import { BrowsePage } from "./pages/BrowsePage";
import { ChartsPage } from "./pages/ChartsPage";
import { SearchPage } from "./pages/SearchPage";
import { MyListPage } from "./pages/MyListPage";
import { SettingsPage } from "./pages/SettingsPage";

const EMPTY_USER_DATA: UserData = {
  settings: {
    api_base_url: "https://vsmov.com/api",
    tmdb_api_key: "",
    language: "vi",
  },
  history: [],
  favorites: [],
  ratings: {},
};

const KNOWN_HOME_SECTION_IDS = new Set([
  "latest",
  "vietnam",
  "series",
  "single",
  "subteam",
  "anime",
  "action",
  "korea",
]);

const HOME_PAGE: AppPage = { name: "home" };
const EMPTY_SLUGS: string[] = [];

export function App({ initialData }: { initialData?: UserData } = {}) {
  const [page, setPage] = useWorkspace<AppPage>("route", HOME_PAGE);
  const [previousPage, setPreviousPage] = useWorkspace<AppPage>("detail.back", HOME_PAGE);
  const route = pageKey(page);
  const contentRef = useRef<HTMLDivElement>(null);
  const scrollReady = useRef(false);
  const [hiddenHistory, setHiddenHistory] = useWorkspace("library.hidden", EMPTY_SLUGS);
  const [recent, setRecent] = useWorkspace("search.recent", EMPTY_SLUGS);
  const [scrolled, setScrolled] = useState(false);
  const [userData, setUserData] = useState<UserData>(initialData ?? EMPTY_USER_DATA);
  const [sections, setSections] = useState<HomeSection[]>([]);
  const [taxonomies, setTaxonomies] = useState<TaxonomiesBundle | null>(null);
  const [homeLoading, setHomeLoading] = useState(true);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [staleRows, setStaleRows] = useState<string[]>([]);
  const [retryingRows, setRetryingRows] = useState<string[]>([]);

  const [playerSession, setPlayerSession] = useState<PlayerSession | null>(
    null,
  );
  const playing = playerSession !== null;
  const playerExtrasRequest = useRef(0);
  const [playerSeasons, setPlayerSeasons] = useState<SeasonItem[]>([]);
  const [playerThumbnails, setPlayerThumbnails] = useState<EpisodeMeta[]>([]);
  const [ratingTarget, setRatingTarget] = useState<RatingTarget | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [undo, setUndo] = useState<(() => void) | null>(null);

  const lang = userData.settings.language ?? "vi";
  const i18nValue = useMemo(
    () => ({
      lang,
      t: (key: I18nKey, vars?: Record<string, string | number>) =>
        translate(lang, key, vars),
    }),
    [lang],
  );
  const t = i18nValue.t;

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((cur) => (cur === msg ? null : cur));
    }, 3000);
  }, []);

  useLayoutEffect(() => {
    if (playing) return;
    const root = document.getElementById("root");
    const content = contentRef.current;
    if (!root || !content) return;
    const saved = getWorkspace("scroll:" + route, 0);
    const focus = getWorkspace("focus:" + route, "");
    scrollReady.current = false;
    root.scrollTop = 0;

    const restore = () => {
      if (!scrollReady.current) {
        root.scrollTop = saved;
        if (root.scrollTop >= saved - 1) scrollReady.current = true;
      }
      if (focus && getWorkspace("focus:" + route, "") === focus) {
        const card = Array.from(content.querySelectorAll<HTMLElement>("[data-focus-key]"))
          .find((node) => node.dataset.focusKey === focus);
        if (card) {
          card.focus({ preventScroll: true });
          setWorkspace("focus:" + route, "");
        }
      }
    };
    const observer = new ResizeObserver(restore);
    observer.observe(content);
    restore();
    const allowScroll = () => { scrollReady.current = true; };
    const timeout = window.setTimeout(allowScroll, 8000);
    const onScroll = () => {
      setScrolled(root.scrollTop > 24);
      if (scrollReady.current) setWorkspace("scroll:" + route, root.scrollTop);
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    root.addEventListener("wheel", allowScroll, { passive: true });
    root.addEventListener("pointerdown", allowScroll);
    window.addEventListener("keydown", allowScroll);
    return () => {
      observer.disconnect();
      window.clearTimeout(timeout);
      root.removeEventListener("scroll", onScroll);
      root.removeEventListener("wheel", allowScroll);
      root.removeEventListener("pointerdown", allowScroll);
      window.removeEventListener("keydown", allowScroll);
    };
  }, [route, playing]);

  useEffect(() => {
    let cancelled = false;
    setHomeLoading(true);
    setHomeError(null);
    tauriApi.getTaxonomies().then((data) => {
      if (!cancelled) setTaxonomies(data);
    }).catch(() => {});
    void (async () => {
      const cached = await tauriApi.getCachedHomeSections().catch(() => []);
      if (cancelled) return;
      setSections(cached);
      setStaleRows([]);
      try {
        const fresh = await tauriApi.getHomeSections();
        if (cancelled) return;
        const stale = cached.filter((row) => !fresh.some((item) => item.id === row.id));
        setSections([...fresh, ...stale]);
        setStaleRows(stale.map((row) => row.id));
      } catch (error) {
        if (cancelled) return;
        setStaleRows(cached.map((row) => row.id));
        setHomeError(typeof error === "string" ? error : "");
      } finally {
        if (!cancelled) setHomeLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [reloadVersion]);

  const refreshHomeRow = async (row: HomeSection) => {
    setRetryingRows((ids) => [...ids, row.id]);
    try {
      const fresh = await tauriApi.refreshHomeSection(row);
      setSections((items) => items.map((item) => item.id === row.id ? fresh : item));
      setStaleRows((ids) => ids.filter((id) => id !== row.id));
    } catch {
      showToast(t("home.loadErrorFallback"));
    } finally {
      setRetryingRows((ids) => ids.filter((id) => id !== row.id));
    }
  };

  const favoriteSlugs = useMemo(
    () => new Set(userData.favorites.map((f) => f.slug)),
    [userData.favorites],
  );

  const historyBySlug = useMemo(() => {
    const map: Record<string, WatchHistoryEntry> = {};
    for (const h of userData.history) {
      map[h.slug] = h;
    }
    return map;
  }, [userData.history]);

  const continueWatchingItems = useMemo<MovieSummary[]>(
    () =>
      userData.history.filter((h) => !hiddenHistory.includes(h.slug)).map((h) => ({
        id: h.slug,
        name: h.name,
        origin_name: h.origin_name,
        slug: h.slug,
        poster_url: h.poster_url,
        thumb_url: h.thumb_url,
        year: null,
        tmdb_type: null,
        vote_average: null,
        modified_time: null,
      })),
    [userData.history, hiddenHistory],
  );

  const continueSubtitles = useMemo(() => {
    const map: Record<string, string> = {};
    for (const h of userData.history) {
      const ep = episodeLabel(lang, h.episode_name);
      map[h.slug] =
        h.position_secs > 5
          ? h.duration_secs > h.position_secs
            ? ep + " · " + (lang === "vi" ? "còn " : "") + formatTimestamp(h.duration_secs - h.position_secs) + (lang === "en" ? " left" : "")
            : ep + " · " + formatTimestamp(h.position_secs)
          : `${ep} · ${h.server_name}`;
    }
    return map;
  }, [userData.history, lang]);

  const continueProgress = useMemo(() => {
    const map: Record<string, number> = {};
    for (const h of userData.history) {
      if (h.duration_secs > 0 && h.position_secs > 0) {
        map[h.slug] = Math.min(
          100,
          Math.round((h.position_secs / h.duration_secs) * 100),
        );
      }
    }
    return map;
  }, [userData.history]);

  const handleToggleFavorite = useCallback(
    async (movie: MovieSummary) => {
      try {
        const favorite = {
          slug: movie.slug,
          name: movie.name,
          origin_name: movie.origin_name,
          poster_url: movie.poster_url,
          thumb_url: movie.thumb_url,
          year: movie.year,
          added_at: Math.floor(Date.now() / 1000),
        };
        const [added, next] = await tauriApi.toggleFavorite(favorite);
        setUserData(next);
        if (!added) setUndo(() => () => {
          void tauriApi.getUserData().then(async (data) => {
            if (!data.favorites.some((item) => item.slug === favorite.slug)) {
              const [, restored] = await tauriApi.toggleFavorite(favorite);
              setUserData(restored);
            }
          }).catch(console.error);
        });
        const title = displayTitle(lang, movie.name, movie.origin_name).primary;
        showToast(
          added
            ? t("toast.addedFavorite", { name: title })
            : t("toast.removedFavorite", { name: title }),
        );
      } catch {
        showToast(t("toast.favoriteError"));
      }
    },
    [showToast, lang, t],
  );

  const handleRecordHistory = useCallback((entry: WatchHistoryEntry) => {
    tauriApi
      .recordWatchHistory(entry)
      .then(setUserData)
      .catch(() => {});
  }, []);

  const handleUpdateProgress = useCallback(
    (
      slug: string,
      episodeSlug: string,
      serverName: string,
      positionSecs: number,
      durationSecs: number,
    ) => {
      tauriApi
        .updateWatchProgress(
          slug,
          episodeSlug,
          serverName,
          positionSecs,
          durationSecs,
        )
        .then(setUserData)
        .catch(() => {});
    },
    [],
  );

  const handleRemoveHistory = useCallback(
    async (slug: string) => {
      const entry = historyBySlug[slug];
      try {
        const next = await tauriApi.removeWatchHistory(slug);
        setUserData(next);
        if (entry) setUndo(() => () => { void tauriApi.recordWatchHistory(entry).then(setUserData); });
      } catch {
        // Ignore
      }
    },
    [historyBySlug],
  );

  const handleSaveRating = useCallback(
    async (target: RatingTarget, rating: number | null) => {
      try {
        const next = await tauriApi.setMovieRating({
          mediaKey: target.mediaKey,
          tmdbId: target.tmdbId,
          imdbId: target.imdbId,
          mediaType: target.mediaType,
          title: target.title,
          posterUrl: target.posterUrl,
          rating,
        });
        setUserData(next);
        showToast(
          rating !== null
            ? t("toast.rated", { rating, title: target.title })
            : t("toast.ratingCleared", { title: target.title }),
        );
      } catch (err) {
        showToast(typeof err === "string" ? err : t("toast.ratingError"));
      }
    },
    [showToast, t],
  );

  const handleToggleWatched = useCallback(
    async (payload: {
      mediaKey: string;
      tmdbId: number | null;
      imdbId: string | null;
      mediaType: string;
      title: string;
      posterUrl: string | null;
    }) => {
      try {
        const next = await tauriApi.toggleWatched(payload);
        setUserData(next);
        const nowWatched = Boolean(next.ratings[payload.mediaKey]?.watched);
        showToast(
          nowWatched
            ? t("toast.watchedOn", { title: payload.title })
            : t("toast.watchedOff", { title: payload.title }),
        );
      } catch (err) {
        showToast(typeof err === "string" ? err : t("toast.watchedError"));
      }
    },
    [showToast, t],
  );

  const navigate = useCallback((nextPage: AppPage) => {
    if (pageKey(nextPage) === route) return;
    if (nextPage.name === "detail" && page.name !== "detail") {
      setPreviousPage(page);
      const focused = document.activeElement?.closest<HTMLElement>("[data-focus-key]");
      setWorkspace("focus:" + route, focused?.dataset.focusKey ?? "movie:" + nextPage.slug);
    }
    setPage(nextPage);
    void flushWorkspace().catch(console.error);
  }, [page, route, setPage, setPreviousPage]);

  const openDetail = useCallback((slug: string) => {
    navigate({ name: "detail", slug });
  }, [navigate]);

  const submitSearch = (keyword: string) => {
    if (keyword.trim()) {
      setRecent((items) => [keyword, ...items.filter((item) => item !== keyword)].slice(0, 8));
      navigate({ name: "search", keyword });
    }
  };

  const fetchPlayerExtras = useCallback((movie: MovieDetail) => {
    const request = ++playerExtrasRequest.current;
    void (async () => {
      const seasons = await tauriApi.getRelatedSeasons(movie.slug);
      if (request !== playerExtrasRequest.current) return;
      setPlayerSeasons(seasons);
      const season = seasons.find((item) => item.slug === movie.slug)?.season_number ??
        movie.tmdb_season ?? null;
      const thumbnails = await tauriApi.getEpisodeThumbnails(movie.imdb_id, movie.origin_name, season);
      if (request === playerExtrasRequest.current) setPlayerThumbnails(thumbnails);
    })().catch(() => {});
  }, []);

  const closePlayer = useCallback(() => {
    playerExtrasRequest.current++;
    setPlayerSession(null);
    setPlayerSeasons([]);
    setPlayerThumbnails([]);
  }, []);

  const handlePlayQuick = useCallback(
    async (slug: string) => {
      try {
        const detail = await tauriApi.getMovieDetail(slug);
        if (detail.episodes.length === 0) {
          openDetail(slug);
          showToast(t("home.noEpisodesToast"));
          return;
        }
        const hist = historyBySlug[slug];
        let srvIdx = preferredServer(detail.episodes);
        let epIdx = 0;
        if (hist) {
          const foundSrv = detail.episodes.findIndex(
            (s) => s.server_name === hist.server_name,
          );
          if (foundSrv >= 0) {
            srvIdx = foundSrv;
            const foundEp = detail.episodes[srvIdx].server_data.findIndex(
              (ep) => ep.slug === hist.episode_slug,
            );
            if (foundEp >= 0) epIdx = foundEp;
          }
        }
        setPlayerSeasons([]);
        setPlayerThumbnails([]);
        setPlayerSession({ movie: detail, serverIndex: srvIdx, episodeIndex: epIdx });
        fetchPlayerExtras(detail);
      } catch {
        openDetail(slug);
      }
    },
    [historyBySlug, showToast, openDetail, fetchPlayerExtras, t],
  );

  const handleStartPlayFromPage = useCallback(
    (
      movie: MovieDetail,
      serverIndex: number,
      episodeIndex: number,
      seasons: SeasonItem[],
      thumbnails: EpisodeMeta[],
      startAt?: number,
    ) => {
      playerExtrasRequest.current++;
      setPlayerSeasons(seasons);
      setPlayerThumbnails(thumbnails);
      setPlayerSession({ movie, serverIndex, episodeIndex, startAt });
      if (seasons.length === 0 || thumbnails.length === 0) {
        fetchPlayerExtras(movie);
      }
    },
    [fetchPlayerExtras],
  );

  const handleSwitchPlayerMovie = useCallback(
    (movie: MovieDetail, serverIndex: number, episodeIndex: number) => {
      setPlayerThumbnails([]);
      setPlayerSession({ movie, serverIndex, episodeIndex });
      fetchPlayerExtras(movie);
    },
    [fetchPlayerExtras],
  );

  const latest = sections.find((section) => section.id === "latest") ?? sections[0];
  const heroCandidates = latest?.items ?? [];

  const hotTopItems = useMemo<MovieSummary[]>(() => {
    const seen = new Set<string>();
    const all: MovieSummary[] = [];
    for (const sec of sections) {
      for (const item of sec.items) {
        if (!seen.has(item.slug)) {
          seen.add(item.slug);
          all.push(item);
        }
      }
    }
    return all
      .sort((a, b) => (b.vote_average ?? 0) - (a.vote_average ?? 0))
      .slice(0, 10);
  }, [sections]);

  return (
    <I18nContext.Provider value={i18nValue}>
    <div className="min-h-screen app-ambient-bg text-neutral-100">
      {!playing && <div className="ambient-backdrop" aria-hidden="true" />}

      <Sidebar
        currentPage={page}
        hidden={playing}
        onNavigate={navigate}
      />

      <TitleBar
        currentPage={page}
        scrolled={scrolled}
        hidden={playing}
        onSearchSubmit={submitSearch}
        recentSearches={recent}
        continueWatching={continueWatchingItems.slice(0, 4)}
        onPlayRecent={handlePlayQuick}
      />

      <CatalogVisible.Provider value={!playing}>
      <div ref={contentRef} className="relative z-10 pl-16 lg:pl-56 page-enter" key={route} data-startup-route={route} hidden={playing}>
      {/* Main Content View */}
      {page.name === "home" && (homeLoading && sections.length === 0 ? (
        <HomeSkeleton />
      ) : (
        <main className="pt-16 pb-16">
          {/* Continue Watching Row */}
              {continueWatchingItems.length > 0 && (
                <MovieRow
                  title={t("home.continueWatching")}
                  wide
                  items={continueWatchingItems}
                  favoriteSlugs={favoriteSlugs}
                  subtitlesBySlug={continueSubtitles}
                  progressBySlug={continueProgress}
                  onSeeAll={() => navigate({ name: "mylist" })}
                  onOpenDetail={openDetail}
                  onPlayQuick={handlePlayQuick}
                  onToggleFavorite={handleToggleFavorite}
                  onRemoveHistory={(slug) => {
                    setHiddenHistory((items) => [...new Set([...items, slug])]);
                    setUndo(() => () => setHiddenHistory((items) => items.filter((item) => item !== slug)));
                  }}
                />
              )}
          {continueWatchingItems.length === 0 && latest && (
            <MovieRow wide title={t("home.section.latest")} items={latest.items} favoriteSlugs={favoriteSlugs}
              onPlayQuick={handlePlayQuick} onOpenDetail={openDetail} onToggleFavorite={handleToggleFavorite}
              stale={staleRows.includes(latest.id)} retrying={retryingRows.includes(latest.id)} onRetry={() => void refreshHomeRow(latest)}
              onSeeAll={() => navigate({ name:"browse", title:t("home.section.latest"), params:{kind:latest.source_kind as BrowseKind, slug:latest.source_slug, page:1, limit:24} })} />
          )}
          <HeroBanner
            candidates={heroCandidates}
            favoriteSlugs={favoriteSlugs}
            onPlaySlug={handlePlayQuick}
            onOpenDetail={openDetail}
            onToggleFavorite={handleToggleFavorite}
          />

          {homeError !== null && sections.length === 0 ? (
            <div className="max-w-lg mx-auto mt-24 mb-12 p-6 rounded-2xl glass-panel border-red-500/30 text-center space-y-4">
              <AlertCircle className="w-10 h-10 text-[#E50914] mx-auto" />
              <p className="text-sm text-neutral-200">
                {homeError || t("home.loadErrorFallback")}
              </p>
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setReloadVersion((v) => v + 1)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-gradient-to-r from-[#E50914] to-[#f97316] text-white text-xs font-bold cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {t("home.retry")}
                </button>
                <button
                  type="button"
                  onClick={() => navigate({ name: "settings" })}
                  className="px-4 py-2 rounded-full glass-pill text-white text-xs font-semibold cursor-pointer"
                >
                  {t("home.configureApi")}
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-6 relative z-20 space-y-4">
              {staleRows.length > 0 && <p role="status" className="mx-5 lg:mx-8 text-sm text-amber-200">{lang === "vi" ? "Đang hiển thị dữ liệu lần trước" : "Showing previously loaded data"}</p>}
              {/* Hot / Trending Wide Ranked Carousel */}
              {hotTopItems.length > 0 && (
                <HotCarousel
                  items={hotTopItems}
                  favoriteSlugs={favoriteSlugs}
                  onOpenDetail={openDetail}
                  onPlayQuick={handlePlayQuick}
                  onToggleFavorite={handleToggleFavorite}
                />
              )}

              {/* API Curated Netflix Rows */}
              {sections.filter((section) => continueWatchingItems.length > 0 || section.id !== latest?.id).map((section) => {
                const sectionTitle = KNOWN_HOME_SECTION_IDS.has(section.id)
                  ? t(`home.section.${section.id}` as I18nKey)
                  : section.title;
                return (
                <MovieRow
                  key={section.id}
                  title={sectionTitle}
                  stale={staleRows.includes(section.id)}
                  retrying={retryingRows.includes(section.id)}
                  onRetry={() => void refreshHomeRow(section)}
                  items={section.items}
                  favoriteSlugs={favoriteSlugs}
                  onSeeAll={() =>
                    navigate({
                      name: "browse",
                      title: section.id === "vietnam"
                        ? t("browse.title.country", { name: lang === "vi" ? "Việt Nam" : "Vietnam" })
                        : sectionTitle,
                      params: {
                        kind: section.source_kind as BrowseKind,
                        slug: section.source_slug,
                        page: 1,
                        limit: 24,
                      },
                    })
                  }
                  onOpenDetail={openDetail}
                  onPlayQuick={handlePlayQuick}
                  onToggleFavorite={handleToggleFavorite}
                />
                );
              })}
            </div>
          )}
        </main>
      ))}

      {page.name === "detail" && (
        <MovieDetailPage
          slug={page.slug}
          favoriteSlugs={favoriteSlugs}
          historyBySlug={historyBySlug}
          ratingsByKey={userData.ratings}
          onBack={() => navigate(previousPage)}
          onSwitchSlug={(nextSlug) => navigate({ name: "detail", slug: nextSlug })}
          onStartPlay={handleStartPlayFromPage}
          onToggleFavorite={handleToggleFavorite}
          onOpenRatingModal={setRatingTarget}
          onToggleWatched={handleToggleWatched}
          onSelectGenre={(slug, name) =>
            navigate({
              name: "browse",
              title: t("browse.title.genre", { name }),
              params: { kind: "genre", slug, page: 1, limit: 24 },
            })
          }
          onSelectCountry={(slug, name) =>
            navigate({
              name: "browse",
              title: t("browse.title.country", { name }),
              params: { kind: "country", slug, page: 1, limit: 24 },
            })
          }
        />
      )}

      {page.name === "charts" && (
        <ChartsPage
          userData={userData}
          onUserDataChange={setUserData}
          onOpenDetail={openDetail}
          onOpenRatingModal={setRatingTarget}
          onToggleWatched={handleToggleWatched}
          onShowToast={showToast}
        />
      )}

      {page.name === "browse" && (
        <BrowsePage
          title={page.title}
          initialParams={page.params}
          taxonomies={taxonomies}
          favoriteSlugs={favoriteSlugs}
          onOpenDetail={openDetail}
          onPlayQuick={handlePlayQuick}
          onToggleFavorite={handleToggleFavorite}
        />
      )}

      {page.name === "search" && (
        <SearchPage
          keyword={page.keyword}
          favoriteSlugs={favoriteSlugs}
          onOpenDetail={openDetail}
          onPlayQuick={handlePlayQuick}
          onToggleFavorite={handleToggleFavorite}
        />
      )}

      {page.name === "mylist" && (
        <MyListPage
          favorites={userData.favorites}
          history={userData.history}
          favoriteSlugs={favoriteSlugs}
          onOpenDetail={openDetail}
          onPlayQuick={handlePlayQuick}
          onToggleFavorite={handleToggleFavorite}
          onRemoveHistory={handleRemoveHistory}
          ratings={userData.ratings}
          hiddenHistory={hiddenHistory}
          onUnhide={(slug) => setHiddenHistory((items) => items.filter((item) => item !== slug))}
        />
      )}

      {page.name === "settings" && (
        <SettingsPage
          userData={userData}
          onUserDataChange={setUserData}
          onBaseUrlApplied={() => setReloadVersion((v) => v + 1)}
        />
      )}
      </div>
      </CatalogVisible.Provider>

      {/* Video Player Overlay */}
      {playerSession && <VideoPlayerModal
        session={playerSession}
        savedHistory={
          playerSession ? historyBySlug[playerSession.movie.slug] : undefined
        }
        seasons={playerSeasons}
        episodeThumbnails={playerThumbnails}
        onClose={closePlayer}
        onSwitchMovie={handleSwitchPlayerMovie}
        onRecordHistory={handleRecordHistory}
        onUpdateProgress={handleUpdateProgress}
        onSaveScene={(scene: SceneBookmark) => {
          const key = "scenes:" + scene.movieSlug;
          setWorkspace(key, [...getWorkspace<SceneBookmark[]>(key, []), scene]);
          showToast(lang === "vi" ? "Đã lưu cảnh" : "Scene saved");
        }}
      />}

      {/* Personal 1-10 Star Rating Modal */}
      <RatingModal
        target={ratingTarget}
        onClose={() => setRatingTarget(null)}
        onSave={handleSaveRating}
      />

      {undo && (
        <div role="status" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] glass-panel rounded-xl px-4 py-3 flex gap-4">
          <button type="button" onClick={() => { undo(); setUndo(null); }}>{lang === "vi" ? "Hoàn tác" : "Undo"}</button>
          <button type="button" onClick={() => setUndo(null)}>{t("titlebar.close")}</button>
        </div>
      )}
      <UpdateNotice hidden={playing} />
      {/* Lightweight Toast */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 px-4 py-2.5 rounded-full glass-panel text-xs sm:text-sm font-medium text-white">
          {toastMessage}
        </div>
      )}
    </div>
    </I18nContext.Provider>
  );
}
export default App;
