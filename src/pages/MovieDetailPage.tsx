import { CatalogImage } from "../components/CatalogImage";
import { foldTitle, preferredServer, useWorkspace } from "../services/workspace";
import { displayTitle, episodeLabel, useI18n } from "../i18n";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronDown,
  Eye,
  Film,
  Layers,
  Loader2,
  Play,
  Plus,
  Search,
  Star,
  Tv,
  Users,
} from "lucide-react";
import type {
  EpisodeMeta,
  ImdbRatingInfo,
  MovieDetail,
  MovieSummary,
  SeasonItem,
  UserRatingEntry,
  WatchHistoryEntry,
  SceneBookmark,
  FollowedSeries,
} from "../types/movie";
import {
  canonicalRatingKey,
  formatTimestamp,
  formatVoteCount,
  parseEpisodeNumber,
  pickBackdropUrl,
  pickPosterUrl,
  stripHtml,
  tauriApi,
} from "../services/tauriApi";
import type { RatingTarget } from "../components/RatingModal";

interface MovieDetailPageProps {
  slug: string;
  favoriteSlugs: Set<string>;
  historyBySlug: Record<string, WatchHistoryEntry>;
  ratingsByKey: Record<string, UserRatingEntry>;
  onBack: () => void;
  onSwitchSlug: (slug: string) => void;
  onStartPlay: (
    movie: MovieDetail,
    serverIndex: number,
    episodeIndex: number,
    seasons: SeasonItem[],
    thumbnails: EpisodeMeta[],
    startAt?: number,
  ) => void;
  onToggleFavorite: (movie: MovieSummary) => void;
  onOpenRatingModal: (target: RatingTarget) => void;
  onToggleWatched: (payload: {
    mediaKey: string;
    tmdbId: number | null;
    imdbId: string | null;
    mediaType: string;
    title: string;
    posterUrl: string | null;
  }) => void;
  onSelectGenre: (slug: string, name: string) => void;
  onSelectCountry: (slug: string, name: string) => void;
}

const NO_SCENES: SceneBookmark[] = [];
const NO_SERIES: Record<string, FollowedSeries> = {};

export function MovieDetailPage({
  slug,
  favoriteSlugs,
  historyBySlug,
  ratingsByKey,
  onBack,
  onSwitchSlug,
  onStartPlay,
  onToggleFavorite,
  onOpenRatingModal,
  onToggleWatched,
  onSelectGenre,
  onSelectCountry,
}: MovieDetailPageProps) {
  const { lang, t } = useI18n();
  const [detail, setDetail] = useState<MovieDetail | null>(null);
  const [seasons, setSeasons] = useState<SeasonItem[]>([]);
  const [thumbnails, setThumbnails] = useState<EpisodeMeta[]>([]);
  const [imdbInfo, setImdbInfo] = useState<ImdbRatingInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useWorkspace<"episodes" | "cast">("tab:" + slug, "episodes");
  const [scenes, setScenes] = useWorkspace("scenes:" + slug, NO_SCENES);
  const [following, setFollowing] = useWorkspace("library.following", NO_SERIES);
  const follow = following[slug];
  const [activeServer, setActiveServer] = useState(0);
  const [seasonDropdownOpen, setSeasonDropdownOpen] = useState(false);
  const [compactMode, setCompactMode] = useWorkspace("compact:" + slug, false);
  const [epSearch, setEpSearch] = useWorkspace("episode.search:" + slug, "");
  const [epSortDesc, setEpSortDesc] = useWorkspace("episode.sort:" + slug, false);
  const [hideSpoilers, setHideSpoilers] = useWorkspace("detail.hideSpoilers", false);

  const historyEntry = detail ? historyBySlug[detail.slug] : undefined;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setActiveServer(0);
    setSeasonDropdownOpen(false);
    setThumbnails([]);
    setImdbInfo(null);

    Promise.all([
      tauriApi.getMovieDetail(slug),
      tauriApi.getRelatedSeasons(slug).catch(() => [] as SeasonItem[]),
    ])
      .then(([res, relSeasons]) => {
        if (cancelled) return;
        setDetail(res);
        setActiveServer(preferredServer(res.episodes));
        const tracked = following[res.slug];
        const available = res.episodes.some((server) => server.server_data.length > 0);
        if (tracked && tracked.available !== available) {
          setFollowing((items) => items[res.slug]
            ? { ...items, [res.slug]: { ...items[res.slug], available } }
            : items);
        }
        setSeasons(relSeasons);

        if (res.imdb_id) {
          tauriApi
            .getImdbRating(res.imdb_id)
            .then((info) => {
              if (!cancelled && info) setImdbInfo(info);
            })
            .catch(() => {});
        }

        const hist = historyBySlug[res.slug];
        if (hist) {
          const srvIdx = res.episodes.findIndex(
            (s) => s.server_name === hist.server_name,
          );
          if (srvIdx >= 0) setActiveServer(srvIdx);
        }

        // Fetch episode preview thumbnails asynchronously (cached 24h in Rust)
        const currentSeasonNum =
          relSeasons.find((s) => s.slug === res.slug)?.season_number ??
          res.tmdb_season ??
          null;
        tauriApi
          .getEpisodeThumbnails(res.imdb_id, res.origin_name, currentSeasonNum)
          .then((metas) => {
            if (!cancelled) setThumbnails(metas);
          })
          .catch(() => {});
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            typeof err === "string" ? err : "",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps

  const thumbnailByNum = useMemo(() => {
    const map: Record<number, EpisodeMeta> = {};
    for (const t of thumbnails) {
      map[t.episode_number] = t;
    }
    return map;
  }, [thumbnails]);

  const currentServer = detail?.episodes[activeServer];

  const displayedEpisodes = useMemo(() => {
    if (!currentServer) return [];
    const mapped = currentServer.server_data.map((ep, originalIndex) => ({
      ep,
      originalIndex,
      epNum: parseEpisodeNumber(ep.name, originalIndex),
    }));
    const q = foldTitle(epSearch.trim());
    const filtered = q
      ? mapped.filter(
          (x) =>
            foldTitle(x.ep.name).includes(q) ||
            foldTitle(episodeLabel(lang, x.ep.name)).includes(q),
        )
      : mapped;
    return epSortDesc ? [...filtered].reverse() : filtered;
  }, [currentServer, epSearch, epSortDesc, lang]);

  if (loading) {
    return (
      <div className="pt-20 pb-16 px-5 lg:px-8 min-h-screen flex flex-col items-center justify-center gap-3 text-neutral-300" data-startup-loading="true">
        <Loader2 className="w-9 h-9 animate-spin text-[#E50914]" />
        <span className="text-sm">{t("detail.loading")}</span>
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="pt-24 pb-16 px-5 lg:px-8 min-h-screen flex flex-col items-center justify-center gap-4 text-center">
        <p className="text-red-400 text-sm">
          {error || t("detail.notFound")}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-full glass-pill text-sm text-white cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          {t("common.back")}
        </button>
      </div>
    );
  }

  const { primary: movieTitle, secondary: alternateTitle } = displayTitle(lang, detail.name, detail.origin_name);
  const backdrop = pickBackdropUrl(detail.thumb_url, detail.poster_url);
  const poster = pickPosterUrl(detail.poster_url, detail.thumb_url);
  const isFav = favoriteSlugs.has(detail.slug);
  const ratingKey = canonicalRatingKey(
    detail.movie_type,
    detail.tmdb_id,
    detail.slug,
  );
  const parsedTmdbId = detail.tmdb_id ? Number(detail.tmdb_id) : null;
  const userRatingEntry = ratingsByKey[ratingKey];
  const isWatched = Boolean(userRatingEntry?.watched);
  const myScore = userRatingEntry?.user_rating ?? null;
  const synopsis = stripHtml(detail.content);
  const currentSeasonMeta = seasons.find((s) => s.slug === detail.slug);
  const currentSeasonLabel = currentSeasonMeta?.season_number
    ? t("detail.season", { num: currentSeasonMeta.season_number })
    : detail.tmdb_season
      ? t("detail.season", { num: detail.tmdb_season })
      : t("detail.currentSeason");

  const findResumeIndices = (): [number, number] => {
    if (detail.episodes.length === 0) return [0, 0];
    if (historyEntry) {
      const sIdx = detail.episodes.findIndex(
        (s) => s.server_name === historyEntry.server_name,
      );
      if (sIdx >= 0) {
        const eIdx = detail.episodes[sIdx].server_data.findIndex(
          (ep) => ep.slug === historyEntry.episode_slug,
        );
        if (eIdx >= 0) return [sIdx, eIdx];
      }
      for (let i = 0; i < detail.episodes.length; i++) {
        const eIdx = detail.episodes[i].server_data.findIndex(
          (ep) => ep.slug === historyEntry.episode_slug,
        );
        if (eIdx >= 0) return [i, eIdx];
      }
    }
    return [preferredServer(detail.episodes), 0];
  };

  const handlePrimaryPlay = () => {
    if (detail.episodes.length === 0) return;
    const [sIdx, eIdx] = findResumeIndices();
    onStartPlay(detail, sIdx, eIdx, seasons, thumbnails);
  };
  const [plannedServerIndex, plannedEpisodeIndex] = findResumeIndices();
  const plannedServer = detail.episodes[plannedServerIndex];
  const plannedEpisode = plannedServer?.server_data[plannedEpisodeIndex];
  const continuing = Boolean(plannedEpisode && historyEntry?.episode_slug === plannedEpisode.slug);

  const getEpisodeProgress = (epSlug: string) => {
    const fromMap = historyEntry?.episodes?.[epSlug];
    if (fromMap) return fromMap;
    if (historyEntry && historyEntry.episode_slug === epSlug) {
      return {
        position_secs: historyEntry.position_secs,
        duration_secs: historyEntry.duration_secs,
        server_name: historyEntry.server_name,
        updated_at: historyEntry.updated_at,
      };
    }
    return null;
  };

  const latestEpisodeLabel =
    currentServer && currentServer.server_data.length > 0
      ? currentServer.server_data[currentServer.server_data.length - 1].name
      : null;

  return (
    <div className="pb-16 min-h-screen">
      {/* Cinematic Backdrop Banner */}
      <div className="relative w-full h-[46vh] min-h-[320px] max-h-[480px] overflow-hidden bg-[#121015]">
        {backdrop ? (
          <CatalogImage
            src={backdrop}
            alt={movieTitle}
            className="w-full h-full object-cover object-center"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-neutral-900 to-[#0c0b0e]" />
        )}

        <div className="absolute inset-0 bg-gradient-to-t from-[#0c0b0e] via-[#0c0b0e]/55 to-black/40" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0c0b0e]/85 via-transparent to-transparent" />

        <button
          type="button"
          onClick={onBack}
          className="absolute top-16 left-5 lg:left-8 z-20 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full glass-pill text-xs sm:text-sm font-semibold text-white cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          {t("common.back")}
        </button>
      </div>

      {/* Main Content Container */}
      <div className="relative z-10 -mt-36 px-5 lg:px-8 space-y-8">
        {/* Top Hero Info Row (matching reference Image 5) */}
        <div className="flex flex-col md:flex-row gap-6 items-start">
          {/* Poster */}
          <div className="w-36 sm:w-44 aspect-[2/3] rounded-2xl overflow-hidden bg-[#17141a] border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.75)] shrink-0">
            {poster ? (
              <CatalogImage
                src={poster}
                alt={movieTitle}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-neutral-600">
                <Film className="w-10 h-10" />
              </div>
            )}
          </div>

          {/* Title, Metadata, Actions */}
          <div className="flex-1 min-w-0 pt-2 md:pt-8 space-y-4">
            <div>
              <h1 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight drop-shadow">
                {movieTitle}
              </h1>
              {alternateTitle && (
                <p className="text-sm sm:text-base text-neutral-300 mt-1 font-medium">
                  {alternateTitle}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
              {imdbInfo && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-400 text-black font-bold">
                  <Star className="w-3.5 h-3.5 fill-black text-black" />
                  IMDb {imdbInfo.rating.toFixed(1)}
                  <span className="font-semibold opacity-80">
                    ({formatVoteCount(imdbInfo.votes)})
                  </span>
                </span>
              )}
              {detail.vote_average !== null && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/30">
                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                  TMDB {detail.vote_average.toFixed(1)}
                </span>
              )}
              {myScore !== null && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-sky-500/20 text-sky-300 border border-sky-400/35">
                  <Star className="w-3.5 h-3.5 fill-sky-400 text-sky-400" />
                  {t("detail.yourScoreBadge", { score: myScore })}
                </span>
              )}
              {detail.quality && (
                <span className="px-2.5 py-1 rounded-full glass-pill text-white">
                  {detail.quality}
                </span>
              )}
              {detail.lang && (
                <span className="px-2.5 py-1 rounded-full glass-pill text-neutral-200">
                  {detail.lang}
                </span>
              )}
              {detail.episode_current && (
                <span className="px-2.5 py-1 rounded-full bg-[#E50914]/20 text-red-300 border border-[#E50914]/35">
                  {detail.episode_current}
                </span>
              )}
            </div>

            {/* 2-Column Metadata Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-1.5 text-xs text-neutral-300 max-w-2xl">
              <div>
                <span className="text-neutral-500">{t("detail.year")} </span>
                <span className="text-neutral-100 font-medium">
                  {detail.year ?? t("common.updating")}
                </span>
              </div>
              <div>
                <span className="text-neutral-500">{t("detail.duration")} </span>
                <span className="text-neutral-100 font-medium">
                  {detail.time || t("common.updating")}
                </span>
              </div>
              <div>
                <span className="text-neutral-500">{t("detail.director")} </span>
                <span className="text-neutral-100 font-medium">
                  {detail.directors.length > 0
                    ? detail.directors.join(", ")
                    : t("common.updating")}
                </span>
              </div>
              <div>
                <span className="text-neutral-500">{t("detail.episodeCount")} </span>
                <span className="text-neutral-100 font-medium">
                  {currentServer
                    ? t("detail.episodeUnit", { count: currentServer.server_data.length })
                    : detail.episode_total || t("common.updating")}
                </span>
              </div>
              {detail.categories.length > 0 && (
                <div className="sm:col-span-2 flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-neutral-500">{t("detail.genres")}</span>
                  {detail.categories.map((cat) => (
                    <button
                      key={cat.slug}
                      type="button"
                      onClick={() => onSelectGenre(cat.slug, cat.name)}
                      className="px-2.5 py-0.5 rounded-full glass-pill text-neutral-200 hover:text-white cursor-pointer"
                    >
                      {cat.name}
                    </button>
                  ))}
                </div>
              )}
              {detail.countries.length > 0 && (
                <div className="sm:col-span-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-neutral-500">{t("detail.countries")}</span>
                  {detail.countries.map((c) => (
                    <button
                      key={c.slug}
                      type="button"
                      onClick={() => onSelectCountry(c.slug, c.name)}
                      className="px-2.5 py-0.5 rounded-full glass-pill text-neutral-200 hover:text-white cursor-pointer"
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Action Buttons (No comments button as requested) */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {detail.episodes.length > 0 ? (
                <button
                  type="button"
                  onClick={handlePrimaryPlay}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-gradient-to-r from-[#E50914] to-[#f97316] text-white font-bold text-sm hover:brightness-110 transition-all cursor-pointer shadow-[0_8px_28px_rgba(229,9,20,0.45)]"
                >
                  <Play className="w-4 h-4 fill-white" />
                  {historyEntry && continuing
                    ? historyEntry.position_secs > 5
                      ? t("detail.resumeAt", {
                          ep: episodeLabel(lang, historyEntry.episode_name),
                          time: formatTimestamp(historyEntry.position_secs),
                        })
                      : t("detail.resumeEp", { ep: episodeLabel(lang, historyEntry.episode_name) })
                    : t("detail.watchNow")}
                </button>
              ) : (
                <span className="px-4 py-2 rounded-full glass-pill text-neutral-300 text-xs font-medium">
                  {t("detail.noEpisodesYet")}
                </span>
              )}

              {plannedServer && plannedEpisode && (
                <p className="w-full text-xs text-neutral-300 sm:w-auto">
                  {plannedServer.server_name} · {episodeLabel(lang, plannedEpisode.name)}
                  {continuing && historyEntry && historyEntry.duration_secs > historyEntry.position_secs && historyEntry.position_secs > 0 &&
                    ` · ${lang === "vi" ? "Còn " : ""}${formatTimestamp(historyEntry.duration_secs - historyEntry.position_secs)}${lang === "vi" ? "" : " left"}`}
                </p>
              )}
              {continuing && plannedEpisode && historyEntry && historyEntry.position_secs > 5 && (
                <button type="button" onClick={() => onStartPlay(detail, plannedServerIndex, plannedEpisodeIndex, seasons, thumbnails, 0)}
                  className="glass-pill rounded-full px-3 py-2 text-xs font-semibold">
                  {lang === "vi" ? "Xem lại từ đầu" : "Restart episode"}
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  onToggleFavorite({
                    id: detail.id,
                    name: detail.name,
                    origin_name: detail.origin_name,
                    slug: detail.slug,
                    poster_url: detail.poster_url,
                    thumb_url: detail.thumb_url,
                    year: detail.year,
                    tmdb_type: detail.movie_type,
                    tmdb_id: detail.tmdb_id,
                    tmdb_season: detail.tmdb_season,
                    imdb_id: detail.imdb_id,
                    vote_average: detail.vote_average,
                    modified_time: null,
                  })
                }
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full glass-pill text-white text-sm font-medium cursor-pointer"
              >
                {isFav ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-400" />
                    {t("detail.saved")}
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    {t("detail.favorite")}
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  onOpenRatingModal({
                    mediaKey: ratingKey,
                    tmdbId: Number.isFinite(parsedTmdbId) ? parsedTmdbId : null,
                    imdbId: detail.imdb_id ?? null,
                    mediaType: detail.movie_type === "tv" || detail.movie_type === "series" ? "tv" : "movie",
                    title: movieTitle,
                    originalTitle: detail.origin_name,
                    posterUrl: poster,
                    year: detail.year,
                    imdbRating: imdbInfo?.rating ?? null,
                    tmdbRating: detail.vote_average,
                    currentRating: myScore,
                  })
                }
                className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full glass-pill text-sm font-medium cursor-pointer ${
                  myScore !== null ? "text-sky-300 border-sky-400/40" : "text-white"
                }`}
              >
                <Star
                  className={`w-4 h-4 ${
                    myScore !== null ? "fill-sky-400 text-sky-400" : "text-amber-400"
                  }`}
                />
                {myScore !== null ? t("detail.myScoreBtn", { score: myScore }) : t("detail.rateBtn")}
              </button>

              <button
                type="button"
                onClick={() =>
                  onToggleWatched({
                    mediaKey: ratingKey,
                    tmdbId: Number.isFinite(parsedTmdbId) ? parsedTmdbId : null,
                    imdbId: detail.imdb_id ?? null,
                    mediaType: detail.movie_type === "tv" || detail.movie_type === "series" ? "tv" : "movie",
                    title: movieTitle,
                    posterUrl: poster,
                  })
                }
                className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full glass-pill text-sm font-medium cursor-pointer ${
                  isWatched
                    ? "text-emerald-300 border-emerald-400/40"
                    : "text-neutral-200"
                }`}
              >
                {isWatched ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    {t("detail.watched")}
                  </>
                ) : (
                  <>
                    <Eye className="w-4 h-4" />
                    {t("detail.markWatched")}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        <section className="mx-5 lg:mx-8 my-4 space-y-4">
        {(detail.movie_type === "series" || follow) && (
          <div className="glass-panel rounded-xl p-4 flex flex-wrap gap-3 items-center text-sm">
            <button type="button" aria-pressed={Boolean(follow)} className="glass-pill rounded-lg px-3 py-2" onClick={() => {
              if (follow) { setFollowing(({[slug]: _, ...rest}) => rest); return; }
              const movie: MovieSummary = {id: detail.id, slug, name: detail.name, origin_name: detail.origin_name, poster_url: detail.poster_url,
                thumb_url: detail.thumb_url, year: detail.year, tmdb_type: "tv", vote_average: detail.vote_average, modified_time: null};
              setFollowing((items) => ({...items, [slug]: {movie, airDate:"", available:detail.episodes.some((server) => server.server_data.length > 0)}}));
            }}>{follow ? (lang === "vi" ? "Bỏ theo dõi series" : "Unfollow series") : (lang === "vi" ? "Theo dõi series" : "Follow series")}</button>
            {follow && <>
              <label className="flex gap-2 items-center">{lang === "vi" ? "Lịch phát" : "Air date"}
                <input type="date" className="rounded-lg bg-neutral-900 p-2" value={follow.airDate} onChange={(event) => {
                  const airDate = event.target.value;
                  setFollowing((items) => ({...items, [slug]: {...follow, airDate, available:detail.episodes.some((server) => server.server_data.length > 0)}}));
                }} />
              </label>
              <span>{detail.episodes.some((server) => server.server_data.length > 0) ? (lang === "vi" ? "Đã có trên VSMOV" : "Available on VSMOV") : (lang === "vi" ? "Chưa có trên VSMOV" : "Unavailable on VSMOV")}</span>
            </>}
          </div>
        )}
        {scenes.length > 0 && <div className="glass-panel rounded-xl p-4 space-y-3">
          <h2 className="font-bold">{lang === "vi" ? "Cảnh đã lưu" : "Saved scenes"}</h2>
          {scenes.map((scene) => {
            const order = detail.episodes.map((server, index) => ({server,index}))
              .sort((a,b) => Number(b.server.server_name === scene.serverName) - Number(a.server.server_name === scene.serverName));
            const match = order.find(({server}) => server.server_data.some((episode) => episode.slug === scene.episodeSlug));
            return <div key={scene.id} className="flex items-center justify-between gap-4 text-sm">
              <button type="button" disabled={!match} className="text-left disabled:opacity-40" onClick={() => {
                if (match) onStartPlay(detail, match.index, match.server.server_data.findIndex((episode) => episode.slug === scene.episodeSlug), seasons, thumbnails, scene.time);
              }}>{episodeLabel(lang, scene.episodeName)} · {formatTimestamp(scene.time)}{scene.note && " · " + scene.note}</button>
              <button type="button" title={lang === "vi" ? "Xóa cảnh" : "Remove scene"} onClick={() => setScenes((items) => items.filter((item) => item.id !== scene.id))}>×</button>
            </div>;
          })}
        </div>}
      </section>

      {/* Latest Episode Banner (matching Images 5–8) */}
        {latestEpisodeLabel && currentServer && (
          <button
            type="button"
            onClick={() =>
              onStartPlay(
                detail,
                activeServer,
                currentServer.server_data.length - 1,
                seasons,
                thumbnails,
              )
            }
            className="w-full text-left px-4 py-3 rounded-2xl glass-panel hover:border-[#E50914]/45 transition-colors flex items-center justify-between gap-3 cursor-pointer"
          >
            <div className="text-xs sm:text-sm text-neutral-200 truncate">
              <span className="text-neutral-400 mr-2">{t("detail.latestEpisode")}</span>
              <span className="font-bold text-amber-300">
                {movieTitle} —{" "}
                {episodeLabel(lang, latestEpisodeLabel)}
              </span>
            </div>
            <span className="text-xs font-semibold text-[#ff5a5f] shrink-0">
              {t("detail.playNowArrow")}
            </span>
          </button>
        )}

        {/* 2-Column Body: Left Synopsis & Seasons, Right Episodes & Cast */}
        <div className="grid grid-cols-1 xl:grid-cols-4 gap-6 items-start">
          {/* Left Column */}
          <div className="xl:col-span-1 space-y-5">
            <section className="rounded-2xl glass-panel p-5 space-y-2.5">
              <h2 className="text-sm font-bold text-white uppercase tracking-wider">
                {t("detail.synopsisTitle")}
              </h2>
              <p className="text-xs sm:text-sm text-neutral-300 leading-relaxed">
                {synopsis || t("detail.noSynopsis")}
              </p>
            </section>

            {/* Related Seasons Overview Card */}
            {seasons.length > 1 && (
              <section className="rounded-2xl glass-panel p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
                    <Layers className="w-4 h-4 text-[#E50914]" />
                    {t("detail.seasonsTitle", { count: seasons.length })}
                  </h2>
                </div>
                <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
                  {seasons.map((s) => {
                    const active = s.slug === detail.slug;
                    return (
                      <button
                        key={s.slug}
                        type="button"
                        onClick={() => {
                          if (!active) onSwitchSlug(s.slug);
                        }}
                        className={`w-full text-left px-3 py-2 rounded-xl border transition-all flex items-center justify-between gap-2 cursor-pointer ${
                          active
                            ? "glass-active-nav text-white"
                            : "border-white/[0.06] bg-white/[0.03] hover:bg-white/[0.08] text-neutral-300"
                        }`}
                      >
                        <div className="min-w-0">
                          <span className="block text-xs font-bold truncate">
                            {s.season_number
                              ? t("detail.season", { num: s.season_number })
                              : s.name}
                          </span>
                          <span className="block text-[11px] text-neutral-400 truncate">
                            {s.year ?? ""} {s.year && s.vote_average ? "·" : ""}{" "}
                            {s.vote_average ? `★ ${s.vote_average.toFixed(1)}` : ""}
                          </span>
                        </div>
                        {active && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#E50914] text-white shrink-0">
                            {t("detail.watchingSeason")}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </div>

          {/* Right Column: Tabs + Episodes / Cast */}
          <div className="xl:col-span-3 space-y-5">
            {/* Tabs (Episodes | Cast — NO Comments) */}
            <div className="flex items-center gap-6 border-b border-white/[0.08] pb-2">
              <button
                type="button"
                onClick={() => setActiveTab("episodes")}
                className={`inline-flex items-center gap-2 pb-2 text-sm font-bold transition-colors border-b-2 -mb-[9px] cursor-pointer ${
                  activeTab === "episodes"
                    ? "text-white border-[#E50914]"
                    : "text-neutral-400 border-transparent hover:text-white"
                }`}
              >
                <Tv className="w-4 h-4" />
                {t("detail.tabEpisodes")}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("cast")}
                className={`inline-flex items-center gap-2 pb-2 text-sm font-bold transition-colors border-b-2 -mb-[9px] cursor-pointer ${
                  activeTab === "cast"
                    ? "text-white border-[#E50914]"
                    : "text-neutral-400 border-transparent hover:text-white"
                }`}
              >
                <Users className="w-4 h-4" />
                {t("detail.tabCast", { count: detail.actors.length })}
              </button>
            </div>

            {activeTab === "episodes" && (
              <div className="space-y-4">
                {/* Controls Bar: Season Dropdown + Servers + Search + Sort + Rút gọn Toggle */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    {/* Season Dropdown */}
                    {seasons.length > 1 && (
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setSeasonDropdownOpen((o) => !o)}
                          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl glass-pill text-xs sm:text-sm font-bold text-white cursor-pointer"
                        >
                          <Layers className="w-4 h-4 text-[#f97316]" />
                          {currentSeasonLabel}
                          <ChevronDown className="w-4 h-4 text-neutral-400" />
                        </button>

                        {seasonDropdownOpen && (
                          <div className="absolute left-0 mt-2 w-64 rounded-2xl bg-[#16131b]/95 backdrop-blur-2xl border border-white/15 shadow-2xl p-1.5 z-30 max-h-72 overflow-y-auto">
                            {seasons.map((s) => {
                              const active = s.slug === detail.slug;
                              return (
                                <button
                                  key={s.slug}
                                  type="button"
                                  onClick={() => {
                                    setSeasonDropdownOpen(false);
                                    if (!active) onSwitchSlug(s.slug);
                                  }}
                                  className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer ${
                                    active
                                      ? "bg-[#E50914] text-white"
                                      : "text-neutral-200 hover:bg-white/10"
                                  }`}
                                >
                                  <span className="truncate">
                                    {s.season_number
                                      ? t("detail.season", { num: s.season_number })
                                      : s.name}
                                  </span>
                                  {s.year && (
                                    <span className="text-[11px] opacity-75 shrink-0">
                                      {s.year}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Server Tabs */}
                    {detail.episodes.map((srv, idx) => (
                      <button
                        key={srv.server_name + idx}
                        type="button"
                        onClick={() => setActiveServer(idx)}
                        className={`px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                          idx === activeServer
                            ? "bg-gradient-to-r from-[#E50914] to-[#f97316] border-transparent text-white shadow-[0_4px_16px_rgba(229,9,20,0.35)]"
                            : "glass-pill text-neutral-300 hover:text-white"
                        }`}
                      >
                        {srv.server_name} ({srv.server_data.length})
                      </button>
                    ))}
                  </div>

                  {/* Right controls: Search + Sort + Rút gọn */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="flex items-center rounded-xl glass-pill px-3 py-1.5 w-36 sm:w-44">
                      <Search className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                      <input
                        type="text"
                        value={epSearch}
                        onChange={(e) => setEpSearch(e.target.value)}
                        placeholder={t("detail.searchEpisodePlaceholder")}
                        className="bg-transparent text-xs text-white placeholder-neutral-400 outline-none px-2 w-full"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => setEpSortDesc((v) => !v)}
                      className="p-2 rounded-xl glass-pill text-neutral-200 hover:text-white cursor-pointer"
                      title={epSortDesc ? t("detail.sortDesc") : t("detail.sortAsc")}
                    >
                      <ArrowUpDown className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setCompactMode((v) => !v)}
                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl glass-pill text-xs font-semibold text-neutral-200 cursor-pointer"
                    >
                      <span>{t("detail.compact")}</span>
                      <span
                        className={`w-8 h-4 rounded-full relative transition-colors ${
                          compactMode ? "bg-[#E50914]" : "bg-white/20"
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-transform ${
                            compactMode ? "left-4.5" : "left-0.5"
                          }`}
                        />
                      </span>
                    </button>
                    <button type="button" aria-pressed={hideSpoilers} onClick={() => setHideSpoilers((value) => !value)}
                      className={`rounded-xl px-3 py-2 text-xs font-semibold ${hideSpoilers ? "glass-active-nav" : "glass-pill"}`}>
                      {lang === "vi" ? "Ẩn nội dung tập" : "Hide episode spoilers"}
                    </button>
                  </div>
                </div>

                {/* Episode Grid */}
                {!currentServer || displayedEpisodes.length === 0 ? (
                  <div className="p-10 rounded-2xl glass-panel text-center text-sm text-neutral-400">
                    {t("detail.noMatchingEpisodes")}
                  </div>
                ) : compactMode ? (
                  <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 gap-2.5">
                    {displayedEpisodes.map(({ ep, originalIndex }) => {
                      const prog = getEpisodeProgress(ep.slug);
                      const isCurrent = historyEntry?.episode_slug === ep.slug;
                      const pct =
                        prog && prog.duration_secs > 0 && prog.position_secs > 0
                          ? Math.min(
                              100,
                              Math.round(
                                (prog.position_secs / prog.duration_secs) * 100,
                              ),
                            )
                          : 0;
                      const label = episodeLabel(lang, ep.name);

                      return (
                        <button
                          key={ep.slug + originalIndex}
                          type="button"
                          onClick={() =>
                            onStartPlay(
                              detail,
                              activeServer,
                              originalIndex,
                              seasons,
                              thumbnails,
                            )
                          }
                          className={`relative overflow-hidden px-3 py-2.5 rounded-xl text-xs font-bold truncate transition-all cursor-pointer border flex items-center justify-center gap-1.5 ${
                            isCurrent
                              ? "bg-gradient-to-r from-[#E50914] to-[#f97316] border-transparent text-white shadow-[0_6px_18px_rgba(229,9,20,0.4)]"
                              : "bg-[#1b1820]/80 border-white/[0.08] text-neutral-200 hover:bg-white/15 hover:border-white/25"
                          }`}
                          title={
                            prog && prog.position_secs > 5
                              ? t("detail.watchedAtTooltip", { label, time: formatTimestamp(prog.position_secs) })
                              : label
                          }
                        >
                          <Play className="w-3 h-3 fill-current shrink-0" />
                          <span className="truncate">{label}</span>
                          {pct > 0 && (
                            <span
                              className="absolute bottom-0 left-0 h-0.5 bg-[#E50914]"
                              style={{ width: `${Math.max(5, pct)}%` }}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                    {displayedEpisodes.map(({ ep, originalIndex, epNum }) => {
                      const meta = thumbnailByNum[epNum];
                      const prog = getEpisodeProgress(ep.slug);
                      const watched = Boolean(prog && prog.duration_secs > 0 && prog.position_secs >= prog.duration_secs - 5);
                      const contentHidden = hideSpoilers && !watched;
                      const thumbSrc = contentHidden ? null : meta?.image_url || backdrop;
                      const isCurrent = historyEntry?.episode_slug === ep.slug;
                      const pct =
                        prog && prog.duration_secs > 0 && prog.position_secs > 0
                          ? Math.min(
                              100,
                              Math.round(
                                (prog.position_secs / prog.duration_secs) * 100,
                              ),
                            )
                          : 0;
                      const label = episodeLabel(lang, ep.name);

                      return (
                        <button
                          key={ep.slug + originalIndex}
                          type="button"
                          onClick={() =>
                            onStartPlay(
                              detail,
                              activeServer,
                              originalIndex,
                              seasons,
                              thumbnails,
                            )
                          }
                          className={`group relative rounded-xl overflow-hidden bg-[#17141a] text-left border transition-transform duration-200 hover:scale-[1.03] cursor-pointer will-change-transform ${
                            isCurrent
                              ? "border-[#f59e0b] shadow-[0_0_22px_rgba(245,158,11,0.3)]"
                              : "border-white/[0.08] hover:border-white/30"
                          }`}
                        >
                          <div className="relative aspect-video w-full overflow-hidden bg-[#1e1a24]">
                            {thumbSrc ? (
                              <CatalogImage
                                src={thumbSrc}
                                fallbackSrc={backdrop}
                                alt={label}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-neutral-600">
                                <Film className="w-8 h-8" />
                              </div>
                            )}

                            <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/30 to-transparent" />

                            {isCurrent && (
                              <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-amber-400 text-black text-[10px] font-extrabold">
                                {t("detail.nowPlayingBadge")}
                              </span>
                            )}

                            {prog && prog.position_secs > 5 && (
                              <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-black/75 border border-white/15 text-[10px] font-semibold text-white">
                                {formatTimestamp(prog.position_secs)}
                              </span>
                            )}

                            <div className="absolute bottom-2 left-2.5 right-2.5">
                              <span className="block text-xs font-bold text-white truncate">
                                {label}
                              </span>
                              {meta?.title && !contentHidden && (
                                <span className="block text-[11px] text-neutral-300 truncate">
                                  {meta.title}
                                </span>
                              )}
                              <span className="block text-[11px] text-neutral-300 truncate">
                                {watched ? (lang === "vi" ? "Đã xem" : "Watched") : prog && prog.position_secs > 0
                                  ? (lang === "vi" ? "Đang xem" : "In progress") : (lang === "vi" ? "Chưa xem" : "Unwatched")}
                              </span>
                            </div>

                            {pct > 0 && (
                              <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/25">
                                <div
                                  className="h-full bg-[#E50914]"
                                  style={{ width: `${Math.max(4, pct)}%` }}
                                />
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {activeTab === "cast" && (
              <div className="rounded-2xl glass-panel p-6">
                {detail.actors.length === 0 ? (
                  <p className="text-sm text-neutral-400">
                    {t("detail.noCast")}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2.5">
                    {detail.actors.map((actor) => (
                      <span
                        key={actor}
                        className="px-3.5 py-2 rounded-xl glass-pill text-xs sm:text-sm font-medium text-neutral-100"
                      >
                        {actor}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
