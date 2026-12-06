import { getWorkspace, setWorkspace } from "../services/workspace";
import { memo, useLayoutEffect, useRef } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { MovieSummary } from "../types/movie";
import { MovieCard } from "./MovieCard";
import { useI18n } from "../i18n";

interface MovieRowProps {
  title: string;
  items: MovieSummary[];
  favoriteSlugs: Set<string>;
  subtitlesBySlug?: Record<string, string>;
  progressBySlug?: Record<string, number>;
  wide?: boolean;
  stale?: boolean;
  retrying?: boolean;
  onRetry?: () => void;
  onSeeAll?: () => void;
  onOpenDetail: (slug: string) => void;
  onPlayQuick?: (slug: string) => void;
  onToggleFavorite?: (movie: MovieSummary) => void;
  onRemoveHistory?: (slug: string) => void;
}

export const MovieRow = memo(function MovieRow({
  title,
  items,
  favoriteSlugs,
  subtitlesBySlug,
  progressBySlug,
  wide = false,
  stale = false,
  retrying = false,
  onRetry,
  onSeeAll,
  onOpenDetail,
  onPlayQuick,
  onToggleFavorite,
  onRemoveHistory,
}: MovieRowProps) {
  const { t } = useI18n();
  const scrollerRef = useRef<HTMLDivElement>(null);

  const key = "row.scroll:" + title;
  useLayoutEffect(() => {
    if (scrollerRef.current) scrollerRef.current.scrollLeft = getWorkspace(key, 0);
  }, [key, items.length]);

  if (items.length === 0) return null;

  const scrollByAmount = (direction: "left" | "right") => {
    const el = scrollerRef.current;
    if (!el) return;
    const distance = Math.max(el.clientWidth * 0.78, 320);
    el.scrollBy({
      left: direction === "left" ? -distance : distance,
      behavior: "smooth",
    });
  };

  return (
    <section className="relative group/row py-3 cv-row">
      <div className="flex items-baseline justify-between px-5 lg:px-8 mb-2.5">
        <h2 className="text-lg sm:text-xl font-bold text-neutral-100 tracking-tight">
          {title}
        </h2>
        {stale && onRetry && (
          <button type="button" onClick={onRetry} disabled={retrying} className="ml-auto mr-3 text-xs text-amber-200">
            {t("common.retry")}
          </button>
        )}
        {onSeeAll && (
          <button
            type="button"
            onClick={onSeeAll}
            className="text-xs font-semibold text-neutral-400 hover:text-white flex items-center gap-0.5 px-2.5 py-1 rounded-full hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            {t("row.seeAll")}
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="relative">
        <button
          type="button"
          onClick={() => scrollByAmount("left")}
          className="hidden md:flex opacity-0 group-hover/row:opacity-100 transition-opacity duration-200 absolute left-2 top-1/2 -translate-y-1/2 z-30 w-10 h-10 rounded-full glass-pill items-center justify-center text-white shadow-xl cursor-pointer"
          aria-label={t("row.scrollLeft")}
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <div
          ref={scrollerRef}
          onScroll={(event) => setWorkspace(key, event.currentTarget.scrollLeft)}
          className="flex gap-3.5 overflow-x-auto no-scrollbar px-5 lg:px-8 py-2 scroll-smooth"
        >
          {items.map((movie) => (
            <div
              key={movie.slug}
              className={wide ? "w-[212px] lg:w-[252px] shrink-0" : "w-[148px] sm:w-[168px] md:w-[182px] shrink-0"}
            >
              <MovieCard
                movie={movie}
                wide={wide}
                isFavorite={favoriteSlugs.has(movie.slug)}
                subtitleBadge={subtitlesBySlug?.[movie.slug]}
                progressPercent={progressBySlug?.[movie.slug]}
                onOpenDetail={onOpenDetail}
                onPlayQuick={onPlayQuick}
                onToggleFavorite={onToggleFavorite}
                onRemoveHistory={onRemoveHistory}
              />
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={() => scrollByAmount("right")}
          className="hidden md:flex opacity-0 group-hover/row:opacity-100 transition-opacity duration-200 absolute right-2 top-1/2 -translate-y-1/2 z-30 w-10 h-10 rounded-full glass-pill items-center justify-center text-white shadow-xl cursor-pointer"
          aria-label={t("row.scrollRight")}
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>
    </section>
  );
});
