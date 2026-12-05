import { useI18n } from "../i18n";
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Filter, RotateCcw } from "lucide-react";
import type {
  BrowseParams,
  MovieSummary,
  PaginatedMovies,
  TaxonomiesBundle,
} from "../types/movie";
import { tauriApi } from "../services/tauriApi";
import { GlassSelect } from "../components/GlassSelect";
import { MovieCard } from "../components/MovieCard";

interface BrowsePageProps {
  title: string;
  initialParams: BrowseParams;
  taxonomies: TaxonomiesBundle | null;
  favoriteSlugs: Set<string>;
  onOpenDetail: (slug: string) => void;
  onPlayQuick: (slug: string) => void;
  onToggleFavorite: (movie: MovieSummary) => void;
}

export function BrowsePage({
  title,
  initialParams,
  taxonomies,
  favoriteSlugs,
  onOpenDetail,
  onPlayQuick,
  onToggleFavorite,
}: BrowsePageProps) {
  const { lang, t } = useI18n();
  const [params, setParams] = useState<BrowseParams>(initialParams);
  const [data, setData] = useState<PaginatedMovies | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setParams(initialParams);
  }, [initialParams]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    tauriApi
      .browseMovies(params)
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
  }, [params]);

  const activeCategory =
    params.kind === "genre" ? params.slug || "" : params.category || "";
  const activeCountry =
    params.kind === "country" ? params.slug || "" : params.country || "";
  const activeYear =
    params.kind === "year" ? params.slug || "" : params.year || "";

  const applyFilterChange = (patch: {
    listSlug?: string;
    category?: string;
    country?: string;
    year?: string;
    movie_type?: string;
    status?: string;
  }) => {
    const nextList =
      patch.listSlug !== undefined
        ? patch.listSlug
        : params.kind === "list"
          ? params.slug || "phim-bo"
          : params.kind === "latest"
            ? "latest"
            : "";

    const nextCategory =
      patch.category !== undefined ? patch.category : activeCategory;
    const nextCountry =
      patch.country !== undefined ? patch.country : activeCountry;
    const nextYear = patch.year !== undefined ? patch.year : activeYear;
    const nextType =
      patch.movie_type !== undefined
        ? patch.movie_type
        : params.movie_type || "";
    const nextStatus =
      patch.status !== undefined ? patch.status : params.status || "";

    const hasSecondaryFilter = Boolean(
      nextCategory || nextCountry || nextYear || nextType || nextStatus,
    );

    if (nextList === "latest" && !hasSecondaryFilter) {
      setParams({ kind: "latest", page: 1, limit: 24 });
      return;
    }

    if (nextList && nextList !== "latest") {
      setParams({
        kind: "list",
        slug: nextList,
        page: 1,
        limit: 24,
        category: nextCategory || undefined,
        country: nextCountry || undefined,
        year: nextYear || undefined,
        movie_type: nextType || undefined,
        status: nextStatus || undefined,
      });
      return;
    }

    if (nextCategory) {
      setParams({
        kind: "genre",
        slug: nextCategory,
        page: 1,
        limit: 24,
        country: nextCountry || undefined,
        year: nextYear || undefined,
        movie_type: nextType || undefined,
        status: nextStatus || undefined,
      });
      return;
    }

    if (nextCountry) {
      setParams({
        kind: "country",
        slug: nextCountry,
        page: 1,
        limit: 24,
        year: nextYear || undefined,
        movie_type: nextType || undefined,
        status: nextStatus || undefined,
      });
      return;
    }

    if (nextYear) {
      setParams({
        kind: "year",
        slug: nextYear,
        page: 1,
        limit: 24,
        movie_type: nextType || undefined,
        status: nextStatus || undefined,
      });
      return;
    }

    setParams({
      kind: "list",
      slug: "phim-bo",
      page: 1,
      limit: 24,
      movie_type: nextType || undefined,
      status: nextStatus || undefined,
    });
  };

  const resetFilters = () => {
    setParams({ kind: "list", slug: "phim-bo", page: 1, limit: 24 });
  };

  const listSelectValue =
    params.kind === "latest"
      ? "latest"
      : params.kind === "list"
        ? params.slug || "phim-bo"
        : "";

  const currentPage = data?.pagination.current_page ?? params.page ?? 1;
  const totalPages = data?.pagination.total_pages ?? 1;

  return (
    <div className="pt-20 pb-14 px-5 lg:px-8 min-h-screen space-y-6">
      {/* Header & Filter Bar */}
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
              {title}
            </h1>
            {data && (
              <p className="text-xs text-neutral-400 mt-1">
                {t("browse.summary", {
                  count: data.pagination.total_items.toLocaleString(lang),
                  page: currentPage,
                  total: totalPages,
                })}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 text-xs font-medium text-neutral-200 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {t("browse.resetFilters")}
          </button>
        </div>

        <div className="relative z-20 flex flex-wrap items-center gap-2.5 p-3.5 rounded-2xl glass-panel">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-400 mr-1">
            <Filter className="w-3.5 h-3.5 text-[#E50914]" />
            {t("browse.filters")}
          </div>

          <GlassSelect
            value={listSelectValue}
            onChange={(val) => applyFilterChange({ listSlug: val })}
            options={[
              { value: "", label: t("browse.list.byTaxonomy") },
              { value: "latest", label: t("browse.list.latest") },
              { value: "phim-bo", label: t("browse.list.series") },
              { value: "phim-le", label: t("browse.list.movies") },
              { value: "subteam", label: t("browse.list.subteam") },
            ]}
          />

          <GlassSelect
            value={activeCategory}
            onChange={(val) => applyFilterChange({ category: val })}
            className="max-w-[190px]"
            options={[
              { value: "", label: t("browse.allGenres") },
              ...(taxonomies?.genres.map((g) => ({
                value: g.slug,
                label: g.name,
              })) ?? []),
            ]}
          />

          <GlassSelect
            value={activeCountry}
            onChange={(val) => applyFilterChange({ country: val })}
            className="max-w-[190px]"
            options={[
              { value: "", label: t("browse.allCountries") },
              ...(taxonomies?.countries.map((c) => ({
                value: c.slug,
                label: c.name,
              })) ?? []),
            ]}
          />

          <GlassSelect
            value={activeYear}
            onChange={(val) => applyFilterChange({ year: val })}
            options={[
              { value: "", label: t("browse.allYears") },
              ...(taxonomies?.years.slice(0, 40).map((y) => ({
                value: y.slug,
                label: y.name,
              })) ?? []),
            ]}
          />

          <GlassSelect
            value={params.movie_type || ""}
            onChange={(val) => applyFilterChange({ movie_type: val })}
            options={[
              { value: "", label: t("browse.allFormats") },
              { value: "single", label: t("browse.format.single") },
              { value: "series", label: t("browse.format.series") },
              { value: "hoathinh", label: t("browse.format.anime") },
              { value: "tvshows", label: t("browse.format.tvshows") },
            ]}
          />

          <GlassSelect
            value={params.status || ""}
            onChange={(val) => applyFilterChange({ status: val })}
            options={[
              { value: "", label: t("browse.allStatus") },
              { value: "completed", label: t("browse.status.completed") },
              { value: "ongoing", label: t("browse.status.ongoing") },
              { value: "trailer", label: t("browse.status.trailer") },
            ]}
          />
        </div>
      </div>

      {/* Results Grid */}
      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {Array.from({ length: 18 }).map((_, idx) => (
            <div
              key={idx}
              className="aspect-[2/3] rounded-md skeleton-shimmer"
            />
          ))}
        </div>
      ) : error !== null ? (
        <div className="py-20 text-center space-y-3">
          <p className="text-red-400 text-sm">{error || t("browse.errorLoad")}</p>
          <button
            type="button"
            onClick={() => setParams((p) => ({ ...p }))}
            className="px-4 py-2 rounded bg-[#E50914] text-white text-xs font-semibold cursor-pointer"
          >
            {t("common.retry")}
          </button>
        </div>
      ) : !data || data.items.length === 0 ? (
        <div className="py-24 text-center text-neutral-400 text-sm">
          {t("browse.empty")}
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

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-3 pt-6">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => {
                  setParams((p) => ({ ...p, page: currentPage - 1 }));
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className="inline-flex items-center gap-1 px-4 py-2 rounded bg-[#242424] hover:bg-white/15 disabled:opacity-35 disabled:pointer-events-none text-xs font-semibold text-white cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                {t("common.prevPage")}
              </button>

              <span className="text-xs text-neutral-300 font-medium px-2">
                {t("common.pageOf", { page: currentPage, total: totalPages })}
              </span>

              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => {
                  setParams((p) => ({ ...p, page: currentPage + 1 }));
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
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
