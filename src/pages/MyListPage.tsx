import { episodeLabel, useI18n } from "../i18n";
import { Bookmark, Clock } from "lucide-react";
import type {
  FavoriteEntry,
  MovieSummary,
  WatchHistoryEntry,
} from "../types/movie";
import { formatTimestamp } from "../services/tauriApi";
import { MovieCard } from "../components/MovieCard";

interface MyListPageProps {
  favorites: FavoriteEntry[];
  history: WatchHistoryEntry[];
  favoriteSlugs: Set<string>;
  onOpenDetail: (slug: string) => void;
  onPlayQuick: (slug: string) => void;
  onToggleFavorite: (movie: MovieSummary) => void;
  onRemoveHistory: (slug: string) => void;
}

export function MyListPage({
  favorites,
  history,
  favoriteSlugs,
  onOpenDetail,
  onPlayQuick,
  onToggleFavorite,
  onRemoveHistory,
}: MyListPageProps) {
  const { lang, t } = useI18n();
  return (
    <div className="pt-20 pb-14 px-5 lg:px-8 min-h-screen space-y-10">
      {/* Favorites */}
      <section className="space-y-4">
        <div className="flex items-center gap-2.5">
          <Bookmark className="w-5 h-5 text-[#E50914]" />
          <h1 className="text-2xl font-extrabold text-white">
            {t("mylist.title", { count: favorites.length })}
          </h1>
        </div>

        {favorites.length === 0 ? (
          <div className="p-8 rounded-2xl glass-panel text-center text-sm text-neutral-400">
            {t("mylist.emptyFavorites")}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {favorites.map((fav) => {
              const summary: MovieSummary = {
                id: fav.slug,
                name: fav.name,
                origin_name: fav.origin_name,
                slug: fav.slug,
                poster_url: fav.poster_url,
                thumb_url: fav.thumb_url,
                year: fav.year,
                tmdb_type: null,
                vote_average: null,
                modified_time: null,
              };
              return (
                <MovieCard
                  key={fav.slug}
                  movie={summary}
                  isFavorite={favoriteSlugs.has(fav.slug)}
                  onOpenDetail={onOpenDetail}
                  onPlayQuick={onPlayQuick}
                  onToggleFavorite={onToggleFavorite}
                />
              );
            })}
          </div>
        )}
      </section>

      {/* Watch History */}
      <section className="space-y-4">
        <div className="flex items-center gap-2.5">
          <Clock className="w-5 h-5 text-[#E50914]" />
          <h2 className="text-xl font-bold text-white">
            {t("mylist.historyTitle", { count: history.length })}
          </h2>
        </div>

        {history.length === 0 ? (
          <div className="p-8 rounded-2xl glass-panel text-center text-sm text-neutral-400">
            {t("mylist.emptyHistory")}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {history.map((h) => {
              const summary: MovieSummary = {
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
              };
              const progressPercent =
                h.duration_secs > 0 && h.position_secs > 0
                  ? Math.min(100, Math.round((h.position_secs / h.duration_secs) * 100))
                  : undefined;
              const badge =
                h.position_secs > 5
                  ? `${episodeLabel(lang, h.episode_name)} · ${formatTimestamp(h.position_secs)}`
                  : `${episodeLabel(lang, h.episode_name)} · ${h.server_name}`;
              return (
                <MovieCard
                  key={h.slug}
                  movie={summary}
                  isFavorite={favoriteSlugs.has(h.slug)}
                  subtitleBadge={badge}
                  progressPercent={progressPercent}
                  onOpenDetail={onOpenDetail}
                  onPlayQuick={onPlayQuick}
                  onToggleFavorite={onToggleFavorite}
                  onRemoveHistory={onRemoveHistory}
                />
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
