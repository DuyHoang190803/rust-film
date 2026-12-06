import { CatalogImage } from "../components/CatalogImage";
import { FeedTail } from "../components/FeedTail";
import { useInfiniteFeed } from "../services/useInfiniteFeed";
import { getWorkspace, useWorkspace } from "../services/workspace";
import { displayTitle, useI18n } from "../i18n";
import { Bookmark, Film, Play, Search } from "lucide-react";
import type { MovieSummary } from "../types/movie";
import { pickBackdropUrl, tauriApi } from "../services/tauriApi";

interface SearchPageProps {
  keyword: string;
  favoriteSlugs: Set<string>;
  onOpenDetail: (slug: string) => void;
  onPlayQuick: (slug: string) => void;
  onToggleFavorite: (movie: MovieSummary) => void;
}

export function SearchPage({
  keyword,
  favoriteSlugs,
  onOpenDetail,
  onPlayQuick,
  onToggleFavorite,
}: SearchPageProps) {
  const { lang, t } = useI18n();
  const vi = lang === "vi";
  const query = keyword.toLowerCase();
  const [kind, setKind] = useWorkspace("search.kind:" + query, "all");
  const feed = useInfiniteFeed("search:" + query, async (page) => {
    const result = await tauriApi.searchMovies(keyword, page, 24);
    return {items:result.items, totalPages:result.pagination.total_pages, totalItems:result.pagination.total_items};
  }, (movie) => movie.slug, Boolean(keyword.trim()), getWorkspace("pagination:" + query, 1));
  const data = feed.state;
  const loading = !data || (data.loading && data.page === 0);
  const error = data?.error ?? null;
  const typeOf = (movie: MovieSummary) => {
    if (movie.tmdb_type === "tv" || movie.tmdb_type === "series") return "series";
    if (movie.tmdb_type === "movie" || movie.tmdb_type === "single") return "movie";
    return null;
  };
  const visibleItems = data?.items.filter((movie) => kind === "all" || typeOf(movie) === kind) ?? [];

  return (
    <div className="pt-20 pb-14 px-5 lg:px-8 min-h-screen space-y-6" data-startup-loading={loading}>
      <div className="flex items-center gap-3">
        <Search className="w-6 h-6 text-[#E50914]" />
        <div>
          <h1 className="text-2xl font-extrabold text-white">
            {t("search.title", { keyword })}
          </h1>
          {data && (
            <p className="text-xs text-neutral-400 mt-0.5">
              {t("search.count", { count: data.totalItems })}
            </p>
          )}
        </div>
      </div>

      {data && (kind !== "all" || data.items.some(typeOf)) && (
        <div className="flex flex-wrap items-center gap-2 text-sm" aria-label={vi ? "Lọc kết quả trên trang này" : "Filter results on this page"}>
          <span className="text-neutral-400">{vi ? "Lọc trang này" : "Filter this page"}</span>
          {[['all', vi ? 'Tất cả' : 'All'], ['series', t('browse.format.series')], ['movie', t('browse.format.single')]].map(([value, label]) => (
            <button type="button" key={value} aria-pressed={kind === value}
              className={`rounded-full px-4 py-2 ${kind === value ? "glass-active-nav" : "glass-pill"}`}
              onClick={() => setKind(value)}>{label}</button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="space-y-3" aria-busy="true">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="h-24 rounded-xl skeleton-shimmer"
            />
          ))}
        </div>
      ) : error !== null && !data?.page ? (
        <div className="py-20 text-center text-red-400 text-sm">{error || t("search.errorLoad")}
          <button className="glass-pill rounded-lg px-4 py-2 ml-3" onClick={() => void feed.loadNext()}>{t("common.retry")}</button>
        </div>
      ) : !data || data.items.length === 0 ? (
        <div className="py-24 text-center text-neutral-400 text-sm">
          {t("search.empty", { keyword })}
          <p className="mt-2">{vi ? "Thử tên gốc hoặc rút ngắn từ khóa." : "Try the original title or a shorter query."}</p>
        </div>
      ) : (
        <>
          {visibleItems.length === 0 && (
            <div className="text-center py-16 text-sm text-neutral-300">
              <p>{vi ? "Trang này chưa có phim khớp bộ lọc." : "No results on this page match the filter."}</p>
              <button type="button" className="glass-pill rounded-lg px-3 py-2 mt-3" onClick={() => setKind("all")}>
                {vi ? "Bỏ bộ lọc" : "Clear filter"}
              </button>
            </div>
          )}
          <div className="space-y-3" onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            const result = (event.target as HTMLElement).closest("[data-focus-key]");
            const results = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-focus-key]"));
            const index = result ? results.indexOf(result as HTMLButtonElement) : -1;
            const next = results[index + (event.key === "ArrowDown" ? 1 : -1)];
            if (next) { event.preventDefault(); next.focus(); }
          }}>
            {visibleItems.map((movie) => {
              const image = pickBackdropUrl(movie.thumb_url, movie.poster_url);
              const title = displayTitle(lang, movie.name, movie.origin_name);
              const type = typeOf(movie);
              return <article key={movie.slug} className="glass-panel rounded-xl flex items-center gap-2 p-2 pr-3">
                <button type="button" data-focus-key={`movie:${movie.slug}`} onClick={() => onOpenDetail(movie.slug)} className="flex min-w-0 flex-1 items-center gap-4 text-left rounded-lg">
                  <span className="aspect-video w-24 sm:w-36 shrink-0 bg-[#211e26] rounded-md overflow-hidden flex items-center justify-center">
                    {image ? <CatalogImage src={image} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" onError={(event) => { event.currentTarget.style.visibility = "hidden"; }} /> : <Film className="w-6 h-6 text-neutral-500" />}
                  </span>
                  <span className="min-w-0">
                    <strong className="block truncate text-sm sm:text-base">{title.primary}</strong>
                    {title.secondary && <span className="block text-xs text-neutral-300 truncate">{title.secondary}</span>}
                    <span className="block mt-1 text-xs text-neutral-400">{[movie.year, type && t(type === "series" ? "browse.format.series" : "browse.format.single")].filter(Boolean).join(" · ")}</span>
                  </span>
                </button>
                <button type="button" className="glass-pill rounded-lg p-2.5" title={t("card.playNow")} onClick={() => onPlayQuick(movie.slug)}><Play className="w-4 h-4" /></button>
                <button type="button" className="glass-pill rounded-lg p-2.5" aria-pressed={favoriteSlugs.has(movie.slug)} title={t(favoriteSlugs.has(movie.slug) ? "card.removeFavorite" : "card.addFavorite")} onClick={() => onToggleFavorite(movie)}><Bookmark className="w-4 h-4" /></button>
              </article>;
            })}
          </div>

        </>
      )}
      {Boolean(data?.page) && <FeedTail hasMore={feed.hasMore} loading={Boolean(data?.loading)} error={error} sentinel={feed.sentinel} retry={() => void feed.loadNext()} layout="rows" />}
    </div>
  );
}
