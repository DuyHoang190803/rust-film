import { CatalogImage } from "./CatalogImage";
import { memo, useState } from "react";
import { Check, Film, Play, Plus, Star, X } from "lucide-react";
import type { MovieSummary } from "../types/movie";
import { pickPosterUrl } from "../services/tauriApi";
import { displayTitle, useI18n } from "../i18n";

interface MovieCardProps {
  movie: MovieSummary;
  isFavorite: boolean;
  subtitleBadge?: string;
  progressPercent?: number;
  wide?: boolean;
  onOpenDetail: (slug: string) => void;
  onPlayQuick?: (slug: string) => void;
  onToggleFavorite?: (movie: MovieSummary) => void;
  onRemoveHistory?: (slug: string) => void;
}

export const MovieCard = memo(function MovieCard({
  movie,
  isFavorite,
  subtitleBadge,
  progressPercent,
  wide = false,
  onOpenDetail,
  onPlayQuick,
  onToggleFavorite,
  onRemoveHistory,
}: MovieCardProps) {
  const { lang, t } = useI18n();
  const [imgError, setImgError] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const imgUrl = wide ? pickPosterUrl(movie.thumb_url, movie.poster_url) : pickPosterUrl(movie.poster_url, movie.thumb_url);
  const titles = displayTitle(lang, movie.name, movie.origin_name);

  return (
    <div
      data-focus-key={"movie:" + movie.slug}
      tabIndex={0}
      role="group"
      aria-label={titles.primary}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          onOpenDetail(movie.slug);
        }
      }}
      onClick={(event) => {
        event.currentTarget.focus({ preventScroll: true });
        onOpenDetail(movie.slug);
      }}
      className="group relative flex-shrink-0 rounded-xl overflow-hidden bg-[#17141a] border border-white/[0.08] hover:border-white/25 cursor-pointer transition-colors duration-150"
    >
      <div className={`relative w-full bg-[#1f1f1f] overflow-hidden ${wide ? "aspect-video" : "aspect-[2/3]"}`}>
        {!loaded && imgUrl && !imgError && (
          <div className="absolute inset-0 skeleton-shimmer" />
        )}

        {imgUrl && !imgError ? (
          <CatalogImage
            src={imgUrl}
            alt={movie.name}
            loading="lazy"
            decoding="async"
            onLoad={() => setLoaded(true)}
            onError={() => setImgError(true)}
            className={`w-full h-full object-cover transition-opacity duration-300 ${
              loaded ? "opacity-100" : "opacity-0"
            }`}
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center bg-gradient-to-b from-neutral-800 to-neutral-900 text-neutral-400">
            <Film className="w-8 h-8 mb-2 opacity-50" />
            <span className="text-xs font-medium line-clamp-3 text-neutral-300">
              {titles.primary}
            </span>
          </div>
        )}

        {/* Top badges */}
        <div className="absolute top-2 left-2 right-2 flex items-start justify-between gap-1 pointer-events-none">
          {movie.vote_average !== null ? (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-black/80 text-[11px] font-semibold text-amber-300">
              <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
              {movie.vote_average.toFixed(1)}
            </span>
          ) : (
            <span />
          )}

          {movie.year && (
            <span className="px-1.5 py-0.5 rounded bg-black/80 text-[11px] font-medium text-neutral-200">
              {movie.year}
            </span>
          )}
        </div>

        {/* Remove button for Continue Watching */}
        {onRemoveHistory && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemoveHistory(movie.slug);
            }}
            className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 w-6 h-6 rounded-full bg-black/80 hover:bg-[#E50914] text-white flex items-center justify-center transition-opacity duration-150 cursor-pointer z-10"
            title={t("card.removeHistory")}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Continue watching badge & progress bar */}
        {!wide && subtitleBadge && (
          <div className="absolute bottom-0 left-0 right-0 px-2.5 pt-2 pb-2 bg-gradient-to-t from-black via-black/85 to-transparent">
            <span className="block text-[11px] font-semibold text-[#E50914] truncate">
              {subtitleBadge}
            </span>
          </div>
        )}

        {typeof progressPercent === "number" && progressPercent > 0 && (
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/25 pointer-events-none z-10">
            <div
              className="h-full bg-[#E50914]"
              style={{ width: `${Math.min(100, Math.max(2, progressPercent))}%` }}
            />
          </div>
        )}

        {/* Hover overlay actions */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/35 to-transparent opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-200 flex flex-col justify-end p-3">
          <div className="flex items-center gap-2 mb-2">
            {onPlayQuick && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onPlayQuick(movie.slug);
                }}
                className="w-8 h-8 rounded-full bg-white text-black flex items-center justify-center hover:bg-neutral-200 transition-colors cursor-pointer"
                title={t("card.playNow")}
              >
                <Play className="w-4 h-4 fill-black ml-0.5" />
              </button>
            )}

            {onToggleFavorite && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleFavorite(movie);
                }}
                className="w-8 h-8 rounded-full bg-black/70 border border-white/40 text-white flex items-center justify-center hover:border-white transition-colors cursor-pointer"
                title={isFavorite ? t("card.removeFavorite") : t("card.addFavorite")}
              >
                {isFavorite ? (
                  <Check className="w-4 h-4 text-emerald-400" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
              </button>
            )}
          </div>

          {!wide && <h3 className="text-xs sm:text-sm font-bold text-white line-clamp-2 leading-snug">
            {titles.primary}
          </h3>}
          {!wide && titles.secondary && (
            <p className="text-[11px] text-neutral-300 line-clamp-1 mt-0.5">
              {titles.secondary}
            </p>
          )}
        </div>
      </div>
      {wide && <div className="px-3 py-2 min-h-14">
        <h3 className="text-sm font-semibold truncate">{titles.primary}</h3>
        <p className="text-xs text-neutral-400 truncate">{subtitleBadge || [titles.secondary, movie.year].filter(Boolean).join(" · ")}</p>
      </div>}
    </div>
  );
});
