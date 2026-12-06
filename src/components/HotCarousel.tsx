import { CatalogImage } from "./CatalogImage";
import { memo, useRef, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Flame,
  Play,
  Plus,
  Star,
} from "lucide-react";
import type { MovieSummary } from "../types/movie";
import { pickBackdropUrl } from "../services/tauriApi";
import { displayTitle, useI18n } from "../i18n";

interface HotCarouselProps {
  items: MovieSummary[];
  favoriteSlugs: Set<string>;
  onOpenDetail: (slug: string) => void;
  onPlayQuick: (slug: string) => void;
  onToggleFavorite: (movie: MovieSummary) => void;
}

export const HotCarousel = memo(function HotCarousel({
  items,
  favoriteSlugs,
  onOpenDetail,
  onPlayQuick,
  onToggleFavorite,
}: HotCarouselProps) {
  const { lang, t } = useI18n();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  if (items.length === 0) return null;

  const scrollByAmount = (direction: "left" | "right") => {
    const el = scrollerRef.current;
    if (!el) return;
    const distance = Math.max(el.clientWidth * 0.78, 360);
    el.scrollBy({
      left: direction === "left" ? -distance : distance,
      behavior: "smooth",
    });
  };

  return (
    <section className="relative group/hot py-4">
      <div className="flex items-center justify-between px-5 lg:px-8 mb-3">
        <div className="flex items-center gap-2.5">
          <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#E50914] to-[#f97316] flex items-center justify-center shadow-[0_0_18px_rgba(229,9,20,0.45)]">
            <Flame className="w-4 h-4 text-white fill-white" />
          </span>
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
              {t("hot.title")}
            </h2>
            <p className="text-[11px] text-neutral-400">
              {t("hot.subtitle")}
            </p>
          </div>
        </div>
      </div>

      <div className="relative">
        <button
          type="button"
          onClick={() => scrollByAmount("left")}
          className="hidden md:flex opacity-0 group-hover/hot:opacity-100 transition-opacity duration-200 absolute left-2 top-1/2 -translate-y-1/2 z-30 w-10 h-10 rounded-full glass-pill items-center justify-center text-white shadow-xl cursor-pointer"
          aria-label={t("row.scrollLeft")}
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <div
          ref={scrollerRef}
          className="flex gap-4 overflow-x-auto no-scrollbar px-5 lg:px-8 py-2 scroll-smooth"
        >
          {items.map((movie, idx) => {
            const backdrop = pickBackdropUrl(movie.thumb_url, movie.poster_url);
            const isFav = favoriteSlugs.has(movie.slug);
            const broken = brokenImages[movie.slug];
            const titles = displayTitle(lang, movie.name, movie.origin_name);

            return (
              <div
                key={movie.slug}
                onClick={() => onOpenDetail(movie.slug)}
                className="group relative w-[265px] sm:w-[305px] flex-shrink-0 rounded-2xl overflow-hidden bg-[#17141a] border border-white/[0.1] hover:border-white/30 cursor-pointer transition-transform duration-200 ease-out hover:scale-[1.03] hover:z-20 shadow-[0_14px_34px_rgba(0,0,0,0.5)] will-change-transform"
              >
                <div className="relative aspect-video w-full overflow-hidden bg-[#1b1820]">
                  {backdrop && !broken ? (
                    <CatalogImage
                      src={backdrop}
                      alt={movie.name}
                      loading="lazy"
                      decoding="async"
                      onError={() =>
                        setBrokenImages((prev) => ({
                          ...prev,
                          [movie.slug]: true,
                        }))
                      }
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-neutral-800 to-neutral-900" />
                  )}

                  {/* Gradient overlay */}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0c0b0e] via-[#0c0b0e]/35 to-black/20" />

                  {/* Stylized Rank Badge */}
                  <div className="absolute top-2.5 left-3 flex items-center gap-2">
                    <span className="text-3xl font-black italic leading-none text-white/90 drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]">
                      #{idx + 1}
                    </span>
                  </div>

                  {/* Top right metadata */}
                  <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                    {movie.vote_average !== null && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/75 border border-amber-400/25 text-[11px] font-bold text-amber-300">
                        <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                        {movie.vote_average.toFixed(1)}
                      </span>
                    )}
                    {movie.year && (
                      <span className="px-2 py-0.5 rounded-full bg-black/75 border border-white/10 text-[11px] font-medium text-neutral-200">
                        {movie.year}
                      </span>
                    )}
                  </div>

                  {/* Bottom Title + Quick Actions */}
                  <div className="absolute bottom-0 left-0 right-0 p-3.5 flex items-end justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-white truncate drop-shadow">
                        {titles.primary}
                      </h3>
                      {titles.secondary && (
                        <p className="text-[11px] text-neutral-300 truncate">
                          {titles.secondary}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 opacity-90 group-hover:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onPlayQuick(movie.slug);
                        }}
                        className="w-8 h-8 rounded-full bg-gradient-to-r from-[#E50914] to-[#f97316] text-white flex items-center justify-center shadow-lg hover:brightness-110 cursor-pointer"
                        title={t("card.playNow")}
                      >
                        <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(movie);
                        }}
                        className="w-8 h-8 rounded-full bg-black/70 border border-white/25 text-white flex items-center justify-center hover:border-white cursor-pointer"
                        title={isFav ? t("card.removeFavorite") : t("card.addFavorite")}
                      >
                        {isFav ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Plus className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => scrollByAmount("right")}
          className="hidden md:flex opacity-0 group-hover/hot:opacity-100 transition-opacity duration-200 absolute right-2 top-1/2 -translate-y-1/2 z-30 w-10 h-10 rounded-full glass-pill items-center justify-center text-white shadow-xl cursor-pointer"
          aria-label={t("row.scrollRight")}
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>
    </section>
  );
});
