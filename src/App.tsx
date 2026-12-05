import { useCallback, useEffect, useMemo, useState } from "react";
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
  TaxonomiesBundle,
  UserData,
  WatchHistoryEntry,
} from "./types/movie";
import { formatTimestamp, tauriApi } from "./services/tauriApi";
import {
  I18nContext,
  displayTitle,
  episodeLabel,
  translate,
  type I18nKey,
} from "./i18n";
import { Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { HeroBanner } from "./components/HeroBanner";
import { HotCarousel } from "./components/HotCarousel";
import { MovieRow } from "./components/MovieRow";
import { VideoPlayerModal } from "./components/VideoPlayerModal";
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
  "series",
  "single",
  "subteam",
  "anime",
  "action",
  "korea",
]);

export function App() {
  const [page, setPage] = useState<AppPage>({ name: "home" });
  const [previousPage, setPreviousPage] = useState<AppPage>({ name: "home" });
  const [scrolled, setScrolled] = useState(false);
  const [userData, setUserData] = useState<UserData>(EMPTY_USER_DATA);
  const [sections, setSections] = useState<HomeSection[]>([]);
  const [taxonomies, setTaxonomies] = useState<TaxonomiesBundle | null>(null);
  const [homeLoading, setHomeLoading] = useState(true);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [reloadVersion, setReloadVersion] = useState(0);

  const [playerSession, setPlayerSession] = useState<PlayerSession | null>(
    null,
  );
  const [playerSeasons, setPlayerSeasons] = useState<SeasonItem[]>([]);
  const [playerThumbnails, setPlayerThumbnails] = useState<EpisodeMeta[]>([]);
  const [ratingTarget, setRatingTarget] = useState<RatingTarget | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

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

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    tauriApi
      .getUserData()
      .then(setUserData)
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    setHomeLoading(true);
    setHomeError(null);

    Promise.all([tauriApi.getHomeSections(), tauriApi.getTaxonomies()])
      .then(([sec, tax]) => {
        if (cancelled) return;
        setSections(sec);
        setTaxonomies(tax);
      })
      .catch((err) => {
        if (!cancelled) {
          setHomeError(typeof err === "string" ? err : "");
        }
      })
      .finally(() => {
        if (!cancelled) setHomeLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [reloadVersion]);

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
      userData.history.map((h) => ({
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
    [userData.history],
  );

  const continueSubtitles = useMemo(() => {
    const map: Record<string, string> = {};
    for (const h of userData.history) {
      const ep = episodeLabel(lang, h.episode_name);
      map[h.slug] =
        h.position_secs > 5
          ? `${ep} · ${formatTimestamp(h.position_secs)}`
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
        const [added, next] = await tauriApi.toggleFavorite({
          slug: movie.slug,
          name: movie.name,
          origin_name: movie.origin_name,
          poster_url: movie.poster_url,
          thumb_url: movie.thumb_url,
          year: movie.year,
          added_at: Math.floor(Date.now() / 1000),
        });
        setUserData(next);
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
      try {
        const next = await tauriApi.removeWatchHistory(slug);
        setUserData(next);
      } catch {
        // Ignore
      }
    },
    [],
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
    setPage((cur) => {
      if (cur.name !== "detail" && nextPage.name === "detail") {
        setPreviousPage(cur);
      }
      return nextPage;
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const openDetail = useCallback(
    (slug: string) => {
      navigate({ name: "detail", slug });
    },
    [navigate],
  );

  const fetchPlayerExtras = useCallback((movie: MovieDetail) => {
    tauriApi
      .getRelatedSeasons(movie.slug)
      .then((rel) => {
        setPlayerSeasons(rel);
        const seasonNum =
          rel.find((s) => s.slug === movie.slug)?.season_number ??
          movie.tmdb_season ??
          null;
        return tauriApi.getEpisodeThumbnails(
          movie.imdb_id,
          movie.origin_name,
          seasonNum,
        );
      })
      .then(setPlayerThumbnails)
      .catch(() => {});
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
        let srvIdx = 0;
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
    ) => {
      setPlayerSeasons(seasons);
      setPlayerThumbnails(thumbnails);
      setPlayerSession({ movie, serverIndex, episodeIndex });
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

  const heroCandidates = sections[0]?.items ?? [];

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
      <div className="ambient-backdrop" aria-hidden="true" />

      <Sidebar
        currentPage={page}
        hidden={playerSession !== null}
        onNavigate={navigate}
      />

      <TitleBar
        currentPage={page}
        scrolled={scrolled}
        hidden={playerSession !== null}
        onSearchSubmit={(keyword) => navigate({ name: "search", keyword })}
      />

      <div className="relative z-10 pl-16 lg:pl-56">
      {/* Main Content View */}
      {page.name === "home" && (
        <main className="pb-16">
          <HeroBanner
            candidates={heroCandidates}
            favoriteSlugs={favoriteSlugs}
            onPlaySlug={handlePlayQuick}
            onOpenDetail={openDetail}
            onToggleFavorite={handleToggleFavorite}
          />

          {homeError !== null && sections.length === 0 ? (
            <div className="max-w-lg mx-auto my-12 p-6 rounded-2xl glass-panel border-red-500/30 text-center space-y-4">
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
              {/* Continue Watching Row */}
              {continueWatchingItems.length > 0 && (
                <MovieRow
                  title={t("home.continueWatching")}
                  items={continueWatchingItems}
                  favoriteSlugs={favoriteSlugs}
                  subtitlesBySlug={continueSubtitles}
                  progressBySlug={continueProgress}
                  onSeeAll={() => navigate({ name: "mylist" })}
                  onOpenDetail={openDetail}
                  onPlayQuick={handlePlayQuick}
                  onToggleFavorite={handleToggleFavorite}
                  onRemoveHistory={handleRemoveHistory}
                />
              )}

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

              {/* Skeletons on initial home load */}
              {homeLoading && sections.length === 0 && (
                <div className="space-y-8 px-8 md:px-14 pt-6">
                  {Array.from({ length: 3 }).map((_, rowIdx) => (
                    <div key={rowIdx} className="space-y-3">
                      <div className="h-5 w-44 rounded skeleton-shimmer" />
                      <div className="flex gap-3 overflow-hidden">
                        {Array.from({ length: 7 }).map((__, colIdx) => (
                          <div
                            key={colIdx}
                            className="w-[168px] aspect-[2/3] rounded-md skeleton-shimmer flex-shrink-0"
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* API Curated Netflix Rows */}
              {sections.map((section) => {
                const sectionTitle = KNOWN_HOME_SECTION_IDS.has(section.id)
                  ? t(`home.section.${section.id}` as I18nKey)
                  : section.title;
                return (
                <MovieRow
                  key={section.id}
                  title={sectionTitle}
                  items={section.items}
                  favoriteSlugs={favoriteSlugs}
                  onSeeAll={() =>
                    navigate({
                      name: "browse",
                      title: sectionTitle,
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
      )}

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

      {/* Video Player Overlay */}
      <VideoPlayerModal
        session={playerSession}
        savedHistory={
          playerSession ? historyBySlug[playerSession.movie.slug] : undefined
        }
        seasons={playerSeasons}
        episodeThumbnails={playerThumbnails}
        onClose={() => setPlayerSession(null)}
        onSwitchMovie={handleSwitchPlayerMovie}
        onRecordHistory={handleRecordHistory}
        onUpdateProgress={handleUpdateProgress}
      />

      {/* Personal 1-10 Star Rating Modal */}
      <RatingModal
        target={ratingTarget}
        onClose={() => setRatingTarget(null)}
        onSave={handleSaveRating}
      />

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
