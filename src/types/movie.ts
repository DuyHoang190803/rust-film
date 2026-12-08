export interface MovieSummary {
  id: string;
  name: string;
  origin_name: string;
  slug: string;
  poster_url: string | null;
  thumb_url: string | null;
  year: number | null;
  tmdb_type: string | null;
  tmdb_id?: string | null;
  tmdb_season?: number | null;
  imdb_id?: string | null;
  vote_average: number | null;
  modified_time: string | null;
}

export interface Pagination {
  total_items: number;
  per_page: number;
  current_page: number;
  total_pages: number;
}

export interface PaginatedMovies {
  items: MovieSummary[];
  pagination: Pagination;
}

export interface TaxonomyItem {
  id: string;
  name: string;
  slug: string;
}

export interface TaxonomiesBundle {
  genres: TaxonomyItem[];
  countries: TaxonomyItem[];
  years: TaxonomyItem[];
}

export interface EpisodeItem {
  name: string;
  slug: string;
  filename: string;
  link_embed: string;
}

export interface EpisodeServer {
  server_name: string;
  server_data: EpisodeItem[];
}

export interface MovieDetail {
  id: string;
  name: string;
  origin_name: string;
  slug: string;
  content: string;
  movie_type: string | null;
  status: string | null;
  poster_url: string | null;
  thumb_url: string | null;
  trailer_url: string | null;
  time: string | null;
  episode_current: string | null;
  episode_total: string | null;
  quality: string | null;
  lang: string | null;
  year: number | null;
  view: number | null;
  vote_average: number | null;
  tmdb_id?: string | null;
  tmdb_season?: number | null;
  imdb_id?: string | null;
  actors: string[];
  directors: string[];
  categories: TaxonomyItem[];
  countries: TaxonomyItem[];
  episodes: EpisodeServer[];
}

export interface SeasonItem {
  slug: string;
  name: string;
  origin_name: string;
  season_number: number | null;
  year: number | null;
  poster_url: string | null;
  thumb_url: string | null;
  vote_average: number | null;
}

export interface EpisodeMeta {
  episode_number: number;
  title: string | null;
  image_url: string | null;
}

export interface HomeSection {
  id: string;
  title: string;
  source_kind: string;
  source_slug: string;
  items: MovieSummary[];
}

export type BrowseKind = "catalog" | "latest" | "list" | "genre" | "country" | "year" | "code";

export interface BrowseParams {
  kind: BrowseKind;
  slug?: string;
  page?: number;
  limit?: number;
  year?: string;
  country?: string;
  category?: string;
  movie_type?: string;
  status?: string;
}

export type AppLanguage = "vi" | "en";

export interface AppSettings {
  api_base_url: string;
  tmdb_api_key: string;
  language: AppLanguage;
}

export interface UserRatingEntry {
  media_key: string;
  tmdb_id: number | null;
  imdb_id: string | null;
  media_type: string;
  title: string;
  poster_url: string | null;
  watched: boolean;
  user_rating: number | null;
  updated_at: number;
}

export interface EpisodeProgress {
  position_secs: number;
  duration_secs: number;
  server_name: string;
  updated_at: number;
}

export interface WatchHistoryEntry {
  slug: string;
  name: string;
  origin_name: string;
  poster_url: string | null;
  thumb_url: string | null;
  episode_slug: string;
  episode_name: string;
  server_name: string;
  updated_at: number;
  position_secs: number;
  duration_secs: number;
  episodes?: Record<string, EpisodeProgress>;
}

export interface FavoriteEntry {
  slug: string;
  name: string;
  origin_name: string;
  poster_url: string | null;
  thumb_url: string | null;
  year: number | null;
  added_at: number;
}

export interface UserData {
  settings: AppSettings;
  history: WatchHistoryEntry[];
  favorites: FavoriteEntry[];
  ratings: Record<string, UserRatingEntry>;
  workspace?: Record<string, unknown>;
}

export interface SceneBookmark {
  id: string;
  movieSlug: string;
  episodeSlug: string;
  episodeName: string;
  serverName: string;
  time: number;
  note: string;
}

export interface FollowedSeries {
  movie: MovieSummary;
  airDate: string;
  available: boolean;
}

export interface ApiTestResult {
  ok: boolean;
  normalized_url: string;
  latency_ms: number;
  sample_count: number;
  error: string | null;
}

export interface PlayerSession {
  movie: MovieDetail;
  serverIndex: number;
  episodeIndex: number;
  startAt?: number;
}

export interface ImdbRatingInfo {
  tconst: string;
  rating: number;
  votes: number;
}

export interface TmdbGenre {
  id: number;
  name: string;
}

export type TmdbChartId =
  | "top_movies"
  | "popular_movies"
  | "top_tv"
  | "popular_tv"
  | "trending_all";

export interface TmdbChartParams {
  chart: TmdbChartId | string;
  page?: number;
  genre_id?: number | null;
  year?: number | null;
  min_rating?: number | null;
  sort_by?: string | null;
  query?: string | null;
}

export interface TmdbChartItem {
  rank: number;
  tmdb_id: number;
  media_type: "movie" | "tv" | string;
  title: string;
  original_title: string;
  overview: string;
  poster_url: string | null;
  backdrop_url: string | null;
  year: number | null;
  release_date: string | null;
  tmdb_rating: number | null;
  tmdb_votes: number;
  imdb_id: string | null;
  imdb_rating: number | null;
  imdb_votes: number | null;
  genre_ids: number[];
}

export interface TmdbChartPage {
  chart: string;
  page: number;
  total_pages: number;
  total_results: number;
  items: TmdbChartItem[];
}

export interface TmdbResolveResult {
  found: boolean;
  slug: string | null;
  name: string | null;
  origin_name: string | null;
  matched_by: string | null;
  candidates: MovieSummary[];
}

export interface TmdbTestResult {
  ok: boolean;
  latency_ms: number;
  error: string | null;
}

export type AppPage =
  | { name: "home" }
  | { name: "detail"; slug: string }
  | { name: "browse"; title: string; params: BrowseParams }
  | { name: "charts" }
  | { name: "search"; keyword: string }
  | { name: "mylist" }
  | { name: "settings" };
