import { useI18n } from "../i18n";
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import type { MovieSummary, PaginatedMovies } from "../types/movie";
import { tauriApi } from "../services/tauriApi";
import { MovieCard } from "../components/MovieCard";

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
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PaginatedMovies | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPage(1);
  }, [keyword]);

  useEffect(() => {
    const trimmed = keyword.trim();
    if (!trimmed) {
      setData(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    tauriApi
      .searchMovies(trimmed, page, 24)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(typeof err === "string" ? err : "");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [keyword, page]);

  const totalPages = data?.pagination.total_pages ?? 1;

  return (
    <div className="pt-20 pb-14 px-5 lg:px-8 min-h-screen space-y-6">
      <div className="flex items-center gap-3">
        <Search className="w-6 h-6 text-[#E50914]" />
        <div>
          <h1 className="text-2xl font-extrabold text-white">
            {t("search.title", { keyword })}
          </h1>
          {data && (
            <p className="text-xs text-neutral-400 mt-0.5">
              {t("search.count", { count: data.pagination.total_items })}
            </p>
          )}
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {Array.from({ length: 12 }).map((_, idx) => (
            <div
              key={idx}
              className="aspect-[2/3] rounded-md skeleton-shimmer"
            />
          ))}
        </div>
      ) : error !== null ? (
        <div className="py-20 text-center text-red-400 text-sm">{error || t("search.errorLoad")}</div>
      ) : !data || data.items.length === 0 ? (
        <div className="py-24 text-center text-neutral-400 text-sm">
          {t("search.empty", { keyword })}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {data.items.map((movie) => (
              <MovieCard
                key={movie.slug}
                movie={movie}
                isFavorite={favoriteSlugs.has(movie.slug)}
                onOpenDetail={onOpenDetail}
                onPlayQuick={onPlayQuick}
                onToggleFavorite={onToggleFavorite}
              />
            ))}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-3 pt-6">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-4 py-2 rounded bg-[#242424] hover:bg-white/15 disabled:opacity-35 disabled:pointer-events-none text-xs font-semibold text-white cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                {t("common.prevPage")}
              </button>
              <span className="text-xs text-neutral-300 font-medium px-2">
                {t("common.pageOf", { page, total: totalPages })}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="inline-flex items-center gap-1 px-4 py-2 rounded bg-[#242424] hover:bg-white/15 disabled:opacity-35 disabled:pointer-events-none text-xs font-semibold text-white cursor-pointer"
              >
                {t("common.nextPage")}
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
