import { useEffect, useState } from "react";
import { Check, Info, Play, Plus, Star } from "lucide-react";
import type { MovieDetail, MovieSummary } from "../types/movie";
import { pickBackdropUrl, stripHtml, tauriApi } from "../services/tauriApi";
import { displayTitle, useI18n } from "../i18n";

interface HeroBannerProps {
  candidates: MovieSummary[];
  favoriteSlugs: Set<string>;
  onPlaySlug: (slug: string) => void;
  onOpenDetail: (slug: string) => void;
  onToggleFavorite: (movie: MovieSummary) => void;
}

export function HeroBanner({
  candidates,
  favoriteSlugs,
  onPlaySlug,
  onOpenDetail,
  onToggleFavorite,
}: HeroBannerProps) {
  const { lang, t } = useI18n();
  const slides = candidates.slice(0, 5);
  const [activeIndex, setActiveIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [detailMap, setDetailMap] = useState<Record<string, MovieDetail>>({});

  const activeMovie = slides[activeIndex];

  useEffect(() => {
    if (slides.length <= 1 || hovered) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % slides.length);
    }, 12000);
    return () => window.clearInterval(timer);
  }, [slides.length, hovered]);

  useEffect(() => {
    if (!activeMovie || detailMap[activeMovie.slug]) return;
    let cancelled = false;
    tauriApi
      .getMovieDetail(activeMovie.slug)
      .then((detail) => {
        if (!cancelled) {
          setDetailMap((prev) => ({ ...prev, [activeMovie.slug]: detail }));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeMovie, detailMap]);

  if (!activeMovie) {
    return (
      <div className="pt-16 px-5 lg:px-8">
        <section className="relative w-full h-[58vh] min-h-[400px] max-h-[600px] rounded-2xl border border-white/[0.08] skeleton-shimmer" />
      </div>
    );
  }

  const detail = detailMap[activeMovie.slug];
  const backdrop = pickBackdropUrl(
    detail?.thumb_url ?? activeMovie.thumb_url,
    detail?.poster_url ?? activeMovie.poster_url,
  );
  const isFav = favoriteSlugs.has(activeMovie.slug);
  const synopsis = stripHtml(detail?.content);
  const vote = detail?.vote_average ?? activeMovie.vote_average;
  const heroTitles = displayTitle(lang, activeMovie.name, activeMovie.origin_name);

  return (
    <div className="pt-16 px-5 lg:px-8">
      <section
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        className="relative w-full h-[60vh] min-h-[420px] max-h-[640px] rounded-2xl overflow-hidden bg-[#141218] border border-white/[0.1] shadow-[0_24px_70px_rgba(0,0,0,0.6)]"
      >
        {backdrop ? (
          <img
            key={backdrop}
            src={backdrop}
            alt={activeMovie.name}
            decoding="async"
            className="absolute inset-0 w-full h-full object-cover object-center transition-opacity duration-700"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-neutral-900 via-[#1a1620] to-[#0c0b0e]" />
        )}

        {/* Netflix + Warm Glass Dual Vignette */}
        <div className="absolute inset-0 bg-gradient-to-r from-[#0c0b0e]/95 via-[#0c0b0e]/60 to-transparent" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0c0b0e] via-[#0c0b0e]/25 to-black/25" />

        {/* Content overlay */}
        <div className="relative z-10 h-full flex flex-col justify-end p-6 sm:p-10 lg:p-12 max-w-3xl">
          <div className="flex flex-wrap items-center gap-2 mb-3 text-xs font-medium text-neutral-100">
            <span className="px-2.5 py-0.5 rounded-full bg-gradient-to-r from-[#E50914] to-[#ea580c] text-white font-bold tracking-wide uppercase shadow-[0_0_16px_rgba(229,9,20,0.45)]">
              {t("hero.featured")}
            </span>
            {activeMovie.year && (
              <span className="px-2.5 py-0.5 rounded-full glass-pill">
                {activeMovie.year}
              </span>
            )}
            {detail?.quality && (
              <span className="px-2.5 py-0.5 rounded-full glass-pill">
                {detail.quality}
              </span>
            )}
            {detail?.lang && (
              <span className="px-2.5 py-0.5 rounded-full glass-pill">
                {detail.lang}
              </span>
            )}
            {vote !== null && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/30 backdrop-blur-md">
                <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                {vote.toFixed(1)}
              </span>
            )}
          </div>

          <h1 className="text-3xl sm:text-5xl font-extrabold text-white tracking-tight leading-tight drop-shadow-lg line-clamp-2">
            {heroTitles.primary}
          </h1>
          {heroTitles.secondary && (
            <p className="text-sm sm:text-base text-neutral-300 mt-1 font-medium">
              {heroTitles.secondary}
            </p>
          )}

          {synopsis && (
            <p className="mt-3 text-sm sm:text-base text-neutral-200/90 leading-relaxed line-clamp-3 max-w-2xl drop-shadow">
              {synopsis}
            </p>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onPlaySlug(activeMovie.slug)}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-gradient-to-r from-[#E50914] to-[#f97316] text-white font-bold text-sm sm:text-base hover:brightness-110 active:scale-95 transition-transform duration-150 cursor-pointer shadow-[0_8px_28px_rgba(229,9,20,0.45)]"
            >
              <Play className="w-4 h-4 fill-white" />
              {t("hero.playNow")}
            </button>

            <button
              type="button"
              onClick={() => onOpenDetail(activeMovie.slug)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full glass-pill text-white font-semibold text-sm sm:text-base active:scale-95 transition-transform duration-150 cursor-pointer"
            >
              <Info className="w-4 h-4" />
              {t("hero.moreInfo")}
            </button>

            <button
              type="button"
              onClick={() => onToggleFavorite(activeMovie)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full glass-pill text-white font-medium text-sm active:scale-95 transition-transform duration-150 cursor-pointer"
              title={isFav ? t("hero.removeTooltip") : t("hero.addTooltip")}
            >
              {isFav ? (
                <>
                  <Check className="w-4 h-4 text-emerald-400" />
                  {t("hero.saved")}
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  {t("hero.addToList")}
                </>
              )}
            </button>
          </div>
        </div>

        {/* Slide indicator pills */}
        {slides.length > 1 && (
          <div className="absolute right-6 bottom-6 z-10 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/45 backdrop-blur-md border border-white/10">
            {slides.map((s, idx) => (
              <button
                key={s.slug}
                type="button"
                onClick={() => setActiveIndex(idx)}
                className={`h-1.5 rounded-full transition-all duration-200 cursor-pointer ${
                  idx === activeIndex
                    ? "w-7 bg-gradient-to-r from-[#E50914] to-[#f97316]"
                    : "w-2 bg-white/35 hover:bg-white/65"
                }`}
                title={s.name}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
