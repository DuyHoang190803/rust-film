import { invoke } from "@tauri-apps/api/core";
import type {
  ApiTestResult,
  BrowseParams,
  EpisodeMeta,
  FavoriteEntry,
  HomeSection,
  MovieDetail,
  PaginatedMovies,
  SeasonItem,
  TaxonomiesBundle,
  TaxonomyItem,
  UserData,
  WatchHistoryEntry,
} from "../types/movie";

export const tauriApi = {
  getHomeSections: () => invoke<HomeSection[]>("get_home_sections"),

  getMovieDetail: (slug: string) =>
    invoke<MovieDetail>("get_movie_detail", { slug }),

  getRelatedSeasons: (slug: string) =>
    invoke<SeasonItem[]>("get_related_seasons", { slug }),

  getEpisodeThumbnails: (
    imdbId: string | null | undefined,
    originName: string,
    season: number | null | undefined,
  ) =>
    invoke<EpisodeMeta[]>("get_episode_thumbnails", {
      imdbId: imdbId ?? null,
      originName,
      season: season ?? null,
    }),

  searchMovies: (keyword: string, page = 1, limit = 24) =>
    invoke<PaginatedMovies>("search_movies", { keyword, page, limit }),

  browseMovies: (params: BrowseParams) =>
    invoke<PaginatedMovies>("browse_movies", { params }),

  getTaxonomies: () => invoke<TaxonomiesBundle>("get_taxonomies"),

  getCodes: () => invoke<TaxonomyItem[]>("get_codes"),

  getActors: () => invoke<TaxonomyItem[]>("get_actors"),

  getUserData: () => invoke<UserData>("get_user_data"),

  recordWatchHistory: (entry: WatchHistoryEntry) =>
    invoke<UserData>("record_watch_history", { entry }),

  updateWatchProgress: (
    slug: string,
    episodeSlug: string,
    serverName: string,
    positionSecs: number,
    durationSecs: number,
  ) =>
    invoke<UserData>("update_watch_progress", {
      slug,
      episodeSlug,
      serverName,
      positionSecs,
      durationSecs,
    }),

  removeWatchHistory: (slug: string) =>
    invoke<UserData>("remove_watch_history", { slug }),

  toggleFavorite: (entry: FavoriteEntry) =>
    invoke<[boolean, UserData]>("toggle_favorite", { entry }),

  updateApiBaseUrl: (url: string) =>
    invoke<UserData>("update_api_base_url", { url }),

  testApiConnection: (url: string) =>
    invoke<ApiTestResult>("test_api_connection", { url }),

  clearCache: () => invoke<void>("clear_cache"),

  setPlayerPointerTracking: (active: boolean) =>
    invoke<void>("set_player_pointer_tracking", { active }),

  setMiniPlayerMode: (enabled: boolean) =>
    invoke<boolean>("set_mini_player_mode", { enabled }),
};

export function pickPosterUrl(
  posterUrl: string | null | undefined,
  thumbUrl: string | null | undefined,
): string | null {
  return posterUrl || thumbUrl || null;
}

export function pickBackdropUrl(
  thumbUrl: string | null | undefined,
  posterUrl: string | null | undefined,
): string | null {
  return thumbUrl || posterUrl || null;
}

export function stripHtml(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatTimestamp(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "0:00";
  const rounded = Math.floor(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0
    ? `${hours}:${pad(mins)}:${pad(secs)}`
    : `${mins}:${pad(secs)}`;
}

export function parseEpisodeNumber(
  epName: string,
  fallbackIndex: number,
): number {
  const m = epName.match(/\d+/);
  if (m) {
    const parsed = parseInt(m[0], 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallbackIndex + 1;
}
