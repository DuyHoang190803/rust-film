import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  Film,
  Flame,
  KeyRound,
  LayoutGrid,
  List,
  Loader2,
  Play,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Star,
  Trophy,
  Tv,
  X,
} from "lucide-react";
import type {
  MovieSummary,
  TmdbChartId,
  TmdbChartItem,
  TmdbChartPage,
  TmdbGenre,
  TmdbTestResult,
  UserData,
  UserRatingEntry,
} from "../types/movie";
import {
  canonicalRatingKey,
  formatVoteCount,
  pickPosterUrl,
  tauriApi,
} from "../services/tauriApi";
import { GlassSelect } from "../components/GlassSelect";
import type { RatingTarget } from "../components/RatingModal";

interface ChartsPageProps {
  userData: UserData;
  onUserDataChange: (next: UserData) => void;
  onOpenDetail: (slug: string) => void;
  onOpenRatingModal: (target: RatingTarget) => void;
  onToggleWatched: (payload: {
    mediaKey: string;
    tmdbId: number | null;
    imdbId: string | null;
    mediaType: string;
    title: string;
    posterUrl: string | null;
  }) => void;
  onShowToast: (msg: string) => void;
}

interface ChartDefinition {
  id: TmdbChartId;
  title: string;
  shortTitle: string;
  subtitle: string;
  mediaKind: "movie" | "tv" | "all";
  icon: typeof Trophy;
}

const CHART_DEFINITIONS: ChartDefinition[] = [
  {
    id: "top_movies",
    title: "Top 250 Phim Lẻ",
    shortTitle: "Top 250 Movies",
    subtitle: "Xếp hạng phim điện ảnh xuất sắc nhất (IMDb & TMDB)",
    mediaKind: "movie",
    icon: Trophy,
  },
  {
    id: "top_tv",
    title: "Top 250 Phim Bộ",
    shortTitle: "Top 250 TV Shows",
    subtitle: "Series truyền hình được đánh giá cao nhất mọi thời đại",
    mediaKind: "tv",
    icon: Tv,
  },
  {
    id: "popular_movies",
    title: "Phim Lẻ Phổ Biến",
    shortTitle: "Popular Movies",
    subtitle: "Những bộ phim điện ảnh đang được quan tâm nhất",
    mediaKind: "movie",
    icon: Film,
  },
  {
    id: "popular_tv",
    title: "Phim Bộ Phổ Biến",
    shortTitle: "Popular TV Shows",
    subtitle: "Series đang thịnh hành và nhiều lượt theo dõi nhất",
    mediaKind: "tv",
    icon: Tv,
  },
  {
    id: "trending_all",
    title: "Xu Hướng Tuần",
    shortTitle: "Trending Week",
    subtitle: "Bảng xếp hạng phim lẻ & series nóng nhất tuần qua",
    mediaKind: "all",
    icon: Flame,
  },
];

const YEAR_OPTIONS = (() => {
  const current = new Date().getFullYear();
  const opts = [{ value: "", label: "Tất cả năm" }];
  for (let y = current; y >= 1970; y--) {
    opts.push({ value: String(y), label: String(y) });
  }
  return opts;
})();

const MIN_RATING_OPTIONS = [
  { value: "", label: "Mọi điểm số" },
  { value: "8.5", label: "Từ 8.5 trở lên" },
  { value: "8.0", label: "Từ 8.0 trở lên" },
  { value: "7.5", label: "Từ 7.5 trở lên" },
  { value: "7.0", label: "Từ 7.0 trở lên" },
  { value: "6.0", label: "Từ 6.0 trở lên" },
];

const SORT_OPTIONS = [
  { value: "rank", label: "Thứ hạng mặc định" },
  { value: "rating_desc", label: "Điểm IMDb / TMDB cao nhất" },
  { value: "votes_desc", label: "Nhiều lượt đánh giá nhất" },
  { value: "year_desc", label: "Mới phát hành trước" },
  { value: "my_rating_desc", label: "Điểm của tôi cao nhất" },
];

const PERSONAL_FILTER_OPTIONS = [
  { value: "all", label: "Tất cả phim" },
  { value: "watched", label: "Đã xem" },
  { value: "unwatched", label: "Chưa xem" },
  { value: "rated", label: "Tôi đã chấm điểm" },
];

export function ChartsPage({
  userData,
  onUserDataChange,
  onOpenDetail,
  onOpenRatingModal,
  onToggleWatched,
  onShowToast,
}: ChartsPageProps) {
  const hasTmdbKey = userData.settings.tmdb_api_key.trim().length > 0;

  // Onboarding TMDB API key state
  const [keyInput, setKeyInput] = useState(userData.settings.tmdb_api_key);
  const [testingKey, setTestingKey] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [keyTestResult, setKeyTestResult] = useState<TmdbTestResult | null>(
    null,
  );

  // Chart & Filter state
  const [activeChart, setActiveChart] = useState<TmdbChartId>("top_movies");
  const [pageNum, setPageNum] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [genreId, setGenreId] = useState<string>("");
  const [year, setYear] = useState<string>("");
  const [minRating, setMinRating] = useState<string>("");
  const [sortBy, setSortBy] = useState<string>("rank");
  const [personalFilter, setPersonalFilter] = useState<string>("all");
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");

  const [genres, setGenres] = useState<TmdbGenre[]>([]);
  const [chartData, setChartData] = useState<TmdbChartPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // VSMOV resolver state
  const [resolvingId, setResolvingId] = useState<number | null>(null);
  const [pickerState, setPickerState] = useState<{
    item: TmdbChartItem;
    candidates: MovieSummary[];
  } | null>(null);

  const currentDef = useMemo(
    () =>
      CHART_DEFINITIONS.find((c) => c.id === activeChart) ??
      CHART_DEFINITIONS[0],
    [activeChart],
  );

  useEffect(() => {
    setKeyInput(userData.settings.tmdb_api_key);
  }, [userData.settings.tmdb_api_key]);

  // Load genres whenever media kind switches
  useEffect(() => {
    if (!hasTmdbKey) return;
    const kind = currentDef.mediaKind === "tv" ? "tv" : "movie";
    tauriApi
      .getTmdbGenres(kind)
      .then(setGenres)
      .catch(() => setGenres([]));
  }, [hasTmdbKey, currentDef.mediaKind]);

  const fetchChart = useCallback(async () => {
    if (!hasTmdbKey) return;
    setLoading(true);
    setError(null);
    try {
      const apiSort =
        sortBy === "my_rating_desc" || sortBy === "rank" ? undefined : sortBy;
      const res = await tauriApi.getTmdbChart({
        chart: activeChart,
        page: pageNum,
        genre_id: genreId ? Number(genreId) : null,
        year: year ? Number(year) : null,
        min_rating: minRating ? Number(minRating) : null,
        sort_by: apiSort ?? null,
        query: submittedQuery.trim() || null,
      });
      setChartData(res);
    } catch (err) {
      setError(
        typeof err === "string"
          ? err
          : "Không thể tải bảng xếp hạng từ TMDB. Vui lòng thử lại.",
      );
    } finally {
      setLoading(false);
    }
  }, [
    hasTmdbKey,
    activeChart,
    pageNum,
    genreId,
    year,
    minRating,
    sortBy,
    submittedQuery,
  ]);

  useEffect(() => {
    fetchChart();
  }, [fetchChart]);

  const switchChart = (nextChart: TmdbChartId) => {
    setActiveChart(nextChart);
    setPageNum(1);
    setGenreId("");
  };

  const resetFilters = () => {
    setSearchInput("");
    setSubmittedQuery("");
    setGenreId("");
    setYear("");
    setMinRating("");
    setSortBy("rank");
    setPersonalFilter("all");
    setPageNum(1);
  };

  const getUserEntry = useCallback(
    (item: TmdbChartItem): UserRatingEntry | undefined => {
      const key = canonicalRatingKey(item.media_type, item.tmdb_id);
      return userData.ratings[key];
    },
    [userData.ratings],
  );

  // Apply client-side personal filter & optional "my_rating_desc" sort
  const displayedItems = useMemo(() => {
    const raw = chartData?.items ?? [];
    const filtered = raw.filter((item) => {
      const entry = getUserEntry(item);
      if (personalFilter === "watched") return Boolean(entry?.watched);
      if (personalFilter === "unwatched") return !entry?.watched;
      if (personalFilter === "rated")
        return entry?.user_rating !== null && entry?.user_rating !== undefined;
      return true;
    });

    if (sortBy === "my_rating_desc") {
      return [...filtered].sort((a, b) => {
        const ra = getUserEntry(a)?.user_rating ?? -1;
        const rb = getUserEntry(b)?.user_rating ?? -1;
        return rb - ra || a.rank - b.rank;
      });
    }
    return filtered;
  }, [chartData?.items, getUserEntry, personalFilter, sortBy]);

  // Insights stats (computed across loaded page + user ratings)
  const insights = useMemo(() => {
    const items = chartData?.items ?? [];
    let scoreSum = 0;
    let scoreCount = 0;
    let watchedInPage = 0;
    let mySum = 0;
    let myCount = 0;

    for (const item of items) {
      const score = item.imdb_rating ?? item.tmdb_rating;
      if (score && score > 0) {
        scoreSum += score;
        scoreCount += 1;
      }
      const entry = getUserEntry(item);
      if (entry?.watched) watchedInPage += 1;
      if (entry?.user_rating) {
        mySum += entry.user_rating;
        myCount += 1;
      }
    }

    const totalWatchedAll = Object.values(userData.ratings).filter(
      (r) => r.watched,
    ).length;
    const totalRatedAll = Object.values(userData.ratings).filter(
      (r) => r.user_rating !== null && r.user_rating !== undefined,
    );
    const overallMyAvg =
      totalRatedAll.length > 0
        ? totalRatedAll.reduce((acc, r) => acc + (r.user_rating ?? 0), 0) /
          totalRatedAll.length
        : null;

    const targetDenom =
      activeChart === "top_movies" || activeChart === "top_tv"
        ? 250
        : Math.max(items.length, 20);
    const watchedPct = Math.min(
      100,
      Math.round((watchedInPage / Math.max(items.length, 1)) * 100),
    );

    return {
      chartAvg: scoreCount > 0 ? scoreSum / scoreCount : null,
      pageMyAvg: myCount > 0 ? mySum / myCount : overallMyAvg,
      watchedInPage,
      pageCount: items.length,
      targetDenom,
      watchedPct,
      totalWatchedAll,
      totalRatedCount: totalRatedAll.length,
    };
  }, [chartData?.items, getUserEntry, userData.ratings, activeChart]);

  const handleWatchOnVsmov = async (item: TmdbChartItem) => {
    setResolvingId(item.tmdb_id);
    try {
      const res = await tauriApi.resolveTmdbToVsmov({
        tmdbId: item.tmdb_id,
        mediaType: item.media_type,
        title: item.title,
        originalTitle: item.original_title,
        imdbId: item.imdb_id,
      });
      if (res.found && res.slug) {
        onOpenDetail(res.slug);
        return;
      }
      if (res.candidates.length > 0) {
        setPickerState({ item, candidates: res.candidates });
      } else {
        onShowToast(
          `Hiện chưa tìm thấy "${item.title}" trong nguồn VSMOV.`,
        );
      }
    } catch (err) {
      onShowToast(
        typeof err === "string"
          ? err
          : "Không thể tìm phim trên VSMOV lúc này.",
      );
    } finally {
      setResolvingId(null);
    }
  };

  const handleTestKey = async () => {
    setTestingKey(true);
    setKeyTestResult(null);
    try {
      const res = await tauriApi.testTmdbKey(keyInput);
      setKeyTestResult(res);
    } catch (err) {
      setKeyTestResult({
        ok: false,
        latency_ms: 0,
        error: typeof err === "string" ? err : "Lỗi kiểm tra TMDB Key.",
      });
    } finally {
      setTestingKey(false);
    }
  };

  const handleSaveKey = async () => {
    const clean = keyInput.trim();
    if (!clean) return;
    setSavingKey(true);
    try {
      const next = await tauriApi.updateTmdbApiKey(clean);
      onUserDataChange(next);
      onShowToast("Đã lưu TMDB API Key!");
    } catch (err) {
      onShowToast(typeof err === "string" ? err : "Không thể lưu TMDB Key.");
    } finally {
      setSavingKey(false);
    }
  };

  const genreOptions = useMemo(
    () => [
      { value: "", label: "Tất cả thể loại" },
      ...genres.map((g) => ({ value: String(g.id), label: g.name })),
    ],
    [genres],
  );

  // Onboarding View if TMDB key not configured yet
  if (!hasTmdbKey) {
    return (
      <div className="pt-20 pb-20 px-6 md:px-10 max-w-3xl mx-auto">
        <div className="rounded-3xl glass-panel p-7 sm:p-9 space-y-6 border border-white/15">
          <div className="flex items-start gap-4">
            <div className="p-3 rounded-2xl bg-amber-500/15 border border-amber-400/30 text-amber-400 shrink-0">
              <Trophy className="w-7 h-7" />
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-widest text-amber-400">
                VSMOV × IMDb CHARTS
              </span>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white mt-1">
                Kích hoạt Bảng xếp hạng Top 250 Phim & Series
              </h1>
              <p className="text-sm text-neutral-300 mt-2 leading-relaxed">
                Để hiển thị đầy đủ Top 250 Phim Lẻ, Top 250 Phim Bộ, bộ lọc đa
                tiêu chí và điểm IMDb chính thức kết hợp đánh giá cá nhân, hãy
                nhập{" "}
                <strong className="text-white">TMDB API Key miễn phí</strong>{" "}
                (hỗ trợ cả API Key v3 lẫn Read Access Token v4).
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-black/35 border border-white/10 p-4 text-xs text-neutral-300 space-y-1.5">
            <p className="font-semibold text-white">
              Cách lấy API Key miễn phí trong 30 giây:
            </p>
            <p>
              1. Đăng nhập tài khoản miễn phí tại{" "}
              <span className="text-amber-300 font-mono">
                themoviedb.org/settings/api
              </span>
            </p>
            <p>2. Tạo API Key (Developer) → Copy &ldquo;API Key&rdquo; hoặc &ldquo;API Read Access Token&rdquo;.</p>
            <p>3. Dán vào ô bên dưới và bấm Lưu &amp; Mở khóa.</p>
          </div>

          <div className="space-y-3">
            <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-400">
              TMDB API Key / Bearer Token
            </label>
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <KeyRound className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  placeholder="Nhập TMDB API Key hoặc v4 Bearer Token..."
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-black/45 border border-white/15 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-amber-400"
                />
              </div>
              <button
                type="button"
                disabled={testingKey || !keyInput.trim()}
                onClick={handleTestKey}
                className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {testingKey ? "Đang kiểm tra..." : "Kiểm tra"}
              </button>
              <button
                type="button"
                disabled={savingKey || !keyInput.trim()}
                onClick={handleSaveKey}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#E50914] to-[#f97316] text-xs font-bold text-white cursor-pointer disabled:opacity-50"
              >
                {savingKey ? "Đang lưu..." : "Lưu & Mở khóa"}
              </button>
            </div>

            {keyTestResult && (
              <div
                className={`rounded-xl p-3 text-xs border ${
                  keyTestResult.ok
                    ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                    : "bg-red-500/10 border-red-500/30 text-red-300"
                }`}
              >
                {keyTestResult.ok
                  ? `Kết nối TMDB thành công (${keyTestResult.latency_ms} ms). Bấm "Lưu & Mở khóa" để bắt đầu!`
                  : keyTestResult.error}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="pt-20 pb-16 px-5 lg:px-8 max-w-[1440px] mx-auto space-y-6">
      {/* Header matching IMDb Charts screenshot */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded bg-amber-400 text-black text-[10px] font-black tracking-wider uppercase">
                IMDb × TMDB CHARTS
              </span>
              <span className="text-xs text-neutral-400">
                Đồng bộ đánh giá cá nhân &amp; xem trực tiếp trên VSMOV
              </span>
            </div>
            <h1 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight mt-2">
              {currentDef.title}
            </h1>
            <p className="text-sm text-neutral-400 mt-1">
              {currentDef.subtitle}
            </p>
          </div>

          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-neutral-300 hover:text-white cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Đặt lại bộ lọc
          </button>
        </div>

        {/* Watched Progress Bar (like "0 OF 250 WATCHED · 0%") */}
        <div className="rounded-2xl bg-[#16141a]/90 border border-white/[0.08] p-4 space-y-2">
          <div className="h-2 w-full rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#E50914] to-amber-400 transition-all duration-300"
              style={{ width: `${insights.watchedPct}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between text-[11px] font-bold tracking-wider uppercase text-neutral-300">
            <span>
              {insights.watchedInPage} / {insights.pageCount || 0} TRONG TRANG ĐÃ
              XEM · TỔNG {insights.totalWatchedAll} PHIM ĐÃ ĐÁNH DẤU
            </span>
            <span className="text-amber-400">{insights.watchedPct}%</span>
          </div>
        </div>

        {/* Controls Bar: Search + Filter toggle + Sort + View switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setPageNum(1);
                setSubmittedQuery(searchInput);
              }}
              className="relative flex-1 min-w-[220px] max-w-sm"
            >
              <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Tìm kiếm phim / series trên TMDB..."
                className="w-full pl-9 pr-8 py-2 rounded-xl bg-white/[0.06] border border-white/[0.1] text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-amber-400/70"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput("");
                    setSubmittedQuery("");
                    setPageNum(1);
                  }}
                  aria-label="Xóa tìm kiếm"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </form>

            <button
              type="button"
              onClick={() => setFiltersOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                filtersOpen
                  ? "bg-amber-400 text-black border-amber-300"
                  : "bg-white/[0.06] text-neutral-200 border-white/[0.1] hover:bg-white/[0.12]"
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Bộ lọc
            </button>

            <span className="text-xs text-neutral-400">
              {chartData
                ? `${chartData.total_results.toLocaleString("vi-VN")} kết quả`
                : ""}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <GlassSelect
              value={sortBy}
              onChange={(val) => {
                setSortBy(val);
                setPageNum(1);
              }}
              options={SORT_OPTIONS}
              className="w-48"
            />

            <div className="inline-flex rounded-xl bg-white/[0.06] border border-white/[0.1] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("list")}
                aria-label="Chế độ danh sách"
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  viewMode === "list"
                    ? "bg-white/15 text-white"
                    : "text-neutral-400 hover:text-white"
                }`}
              >
                <List className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                aria-label="Chế độ lưới"
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  viewMode === "grid"
                    ? "bg-white/15 text-white"
                    : "text-neutral-400 hover:text-white"
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Multi-Filter Bar */}
        {filtersOpen && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-3.5 rounded-2xl bg-[#16141a]/90 border border-white/[0.08]">
            <GlassSelect
              value={genreId}
              onChange={(val) => {
                setGenreId(val);
                setPageNum(1);
              }}
              options={genreOptions}
              disabled={currentDef.mediaKind === "all" && !submittedQuery}
              placeholder="Thể loại"
            />
            <GlassSelect
              value={year}
              onChange={(val) => {
                setYear(val);
                setPageNum(1);
              }}
              options={YEAR_OPTIONS}
              placeholder="Năm phát hành"
            />
            <GlassSelect
              value={minRating}
              onChange={(val) => {
                setMinRating(val);
                setPageNum(1);
              }}
              options={MIN_RATING_OPTIONS}
              placeholder="Điểm tối thiểu"
            />
            <GlassSelect
              value={personalFilter}
              onChange={setPersonalFilter}
              options={PERSONAL_FILTER_OPTIONS}
              placeholder="Trạng thái xem"
            />
          </div>
        )}
      </div>

      {/* Main 2-Column Content (Ranked List + Right Sidebar Insights) */}
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-6 items-start">
        {/* Left: Chart Results */}
        <div className="space-y-3 min-w-0">
          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 8 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-28 rounded-2xl skeleton-shimmer border border-white/[0.06]"
                />
              ))}
            </div>
          ) : error ? (
            <div className="rounded-2xl bg-[#16141a]/90 border border-red-500/30 p-6 text-center space-y-3">
              <p className="text-sm text-red-300">{error}</p>
              <button
                type="button"
                onClick={fetchChart}
                className="px-4 py-2 rounded-xl bg-[#E50914] text-xs font-bold text-white cursor-pointer"
              >
                Thử lại
              </button>
            </div>
          ) : displayedItems.length === 0 ? (
            <div className="rounded-2xl bg-[#16141a]/90 border border-white/[0.08] p-10 text-center space-y-2">
              <p className="text-base font-semibold text-white">
                Không có phim nào khớp bộ lọc hiện tại
              </p>
              <p className="text-xs text-neutral-400">
                Hãy thử đổi bộ lọc hoặc chuyển sang trang tiếp theo.
              </p>
            </div>
          ) : viewMode === "list" ? (
            <div className="space-y-2.5">
              {displayedItems.map((item) => {
                const mediaKey = canonicalRatingKey(
                  item.media_type,
                  item.tmdb_id,
                );
                const userEntry = getUserEntry(item);
                const watched = Boolean(userEntry?.watched);
                const myScore = userEntry?.user_rating ?? null;
                const displayRating = item.imdb_rating ?? item.tmdb_rating;
                const displayVotes = item.imdb_rating
                  ? item.imdb_votes
                  : item.tmdb_votes;
                const ratingSource = item.imdb_rating ? "IMDb" : "TMDB";
                const isTop3 = item.rank <= 3 && !submittedQuery;
                const isResolving = resolvingId === item.tmdb_id;

                return (
                  <div
                    key={`${item.media_type}-${item.tmdb_id}`}
                    className="group flex flex-col sm:flex-row sm:items-center gap-4 p-3.5 rounded-2xl bg-[#16141a]/90 hover:bg-[#1e1b24] border border-white/[0.08] hover:border-white/[0.16] transition-colors"
                  >
                    {/* Poster + Quick Watched Corner */}
                    <div className="flex items-start gap-3.5 flex-1 min-w-0">
                      <div className="relative w-16 sm:w-[72px] aspect-[2/3] rounded-xl overflow-hidden bg-[#0e0d11] border border-white/10 shrink-0">
                        {pickPosterUrl(item.poster_url, null) ? (
                          <img
                            src={item.poster_url!}
                            alt={item.title}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-neutral-600">
                            <Film className="w-5 h-5" />
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        {/* Rank + Title */}
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-md text-xs font-extrabold tabular-nums ${
                              isTop3
                                ? "bg-amber-400 text-black"
                                : "bg-white/[0.09] text-neutral-200"
                            }`}
                          >
                            #{item.rank}
                          </span>
                          <h3 className="text-sm sm:text-base font-bold text-white truncate">
                            {item.title}
                          </h3>
                        </div>

                        {/* Original title + year + type */}
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-neutral-400">
                          {item.original_title &&
                            item.original_title !== item.title && (
                              <span className="truncate max-w-xs text-neutral-300">
                                {item.original_title}
                              </span>
                            )}
                          {item.year && <span>{item.year}</span>}
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] font-semibold uppercase text-neutral-300">
                            {item.media_type === "tv" ? "Series" : "Movie"}
                          </span>
                        </div>

                        {/* Ratings + Watched Inline Row */}
                        <div className="flex flex-wrap items-center gap-3 pt-0.5 text-xs">
                          {displayRating !== null && (
                            <span className="inline-flex items-center gap-1 font-bold text-white">
                              <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                              {displayRating.toFixed(1)}
                              <span className="text-[11px] font-normal text-neutral-400">
                                {displayVotes
                                  ? `(${formatVoteCount(displayVotes)}) · ${ratingSource}`
                                  : `· ${ratingSource}`}
                              </span>
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              onOpenRatingModal({
                                mediaKey,
                                tmdbId: item.tmdb_id,
                                imdbId: item.imdb_id,
                                mediaType: item.media_type,
                                title: item.title,
                                originalTitle: item.original_title,
                                posterUrl: item.poster_url,
                                year: item.year,
                                imdbRating: item.imdb_rating,
                                tmdbRating: item.tmdb_rating,
                                currentRating: myScore,
                              })
                            }
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                              myScore !== null
                                ? "bg-sky-500/20 text-sky-300 border border-sky-400/35 hover:bg-sky-500/30"
                                : "bg-white/[0.05] text-sky-300 hover:bg-white/[0.12] border border-white/[0.08]"
                            }`}
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${
                                myScore !== null
                                  ? "fill-sky-400 text-sky-400"
                                  : "text-sky-400"
                              }`}
                            />
                            {myScore !== null ? `${myScore}/10` : "Chấm điểm"}
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              onToggleWatched({
                                mediaKey,
                                tmdbId: item.tmdb_id,
                                imdbId: item.imdb_id,
                                mediaType: item.media_type,
                                title: item.title,
                                posterUrl: item.poster_url,
                              })
                            }
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                              watched
                                ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400/35 hover:bg-emerald-500/30"
                                : "bg-white/[0.05] text-neutral-300 hover:text-white hover:bg-white/[0.12] border border-white/[0.08]"
                            }`}
                          >
                            {watched ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                                Đã xem
                              </>
                            ) : (
                              <>
                                <Eye className="w-3.5 h-3.5" />
                                Đánh dấu đã xem
                              </>
                            )}
                          </button>
                        </div>

                        {item.overview && (
                          <p className="text-xs text-neutral-400 line-clamp-2 pt-0.5">
                            {item.overview}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Right CTA: Watch on VSMOV */}
                    <div className="flex sm:flex-col items-center sm:items-end justify-end gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isResolving}
                        onClick={() => handleWatchOnVsmov(item)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#E50914] to-[#f97316] text-white text-xs font-bold hover:brightness-110 transition-all cursor-pointer disabled:opacity-60"
                      >
                        {isResolving ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Đang tìm...
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5 fill-white" />
                            Xem VSMOV
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* Grid View */
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
              {displayedItems.map((item) => {
                const mediaKey = canonicalRatingKey(
                  item.media_type,
                  item.tmdb_id,
                );
                const userEntry = getUserEntry(item);
                const watched = Boolean(userEntry?.watched);
                const myScore = userEntry?.user_rating ?? null;
                const displayRating = item.imdb_rating ?? item.tmdb_rating;
                const isResolving = resolvingId === item.tmdb_id;

                return (
                  <div
                    key={`${item.media_type}-${item.tmdb_id}`}
                    className="rounded-2xl bg-[#16141a]/90 border border-white/[0.08] overflow-hidden flex flex-col"
                  >
                    <div className="relative aspect-[2/3] bg-[#0e0d11] overflow-hidden">
                      {item.poster_url ? (
                        <img
                          src={item.poster_url}
                          alt={item.title}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-neutral-600">
                          <Film className="w-8 h-8" />
                        </div>
                      )}

                      <span
                        className={`absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md text-xs font-extrabold ${
                          item.rank <= 3
                            ? "bg-amber-400 text-black"
                            : "bg-black/80 text-white border border-white/15"
                        }`}
                      >
                        #{item.rank}
                      </span>

                      {watched && (
                        <span className="absolute top-2.5 right-2.5 p-1 rounded-full bg-emerald-500 text-black shadow">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </div>

                    <div className="p-3 space-y-2 flex-1 flex flex-col justify-between">
                      <div>
                        <h3 className="text-xs font-bold text-white line-clamp-2">
                          {item.title}
                        </h3>
                        <p className="text-[11px] text-neutral-400 mt-0.5">
                          {item.year ?? "—"} ·{" "}
                          {displayRating !== null
                            ? `★ ${displayRating.toFixed(1)}`
                            : "N/A"}
                        </p>
                      </div>

                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenRatingModal({
                                mediaKey,
                                tmdbId: item.tmdb_id,
                                imdbId: item.imdb_id,
                                mediaType: item.media_type,
                                title: item.title,
                                originalTitle: item.original_title,
                                posterUrl: item.poster_url,
                                year: item.year,
                                imdbRating: item.imdb_rating,
                                tmdbRating: item.tmdb_rating,
                                currentRating: myScore,
                              })
                            }
                            className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-semibold text-sky-300 cursor-pointer"
                          >
                            <Star className="w-3 h-3" />
                            {myScore ? `${myScore}/10` : "Chấm"}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onToggleWatched({
                                mediaKey,
                                tmdbId: item.tmdb_id,
                                imdbId: item.imdb_id,
                                mediaType: item.media_type,
                                title: item.title,
                                posterUrl: item.poster_url,
                              })
                            }
                            aria-label="Đánh dấu đã xem"
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                              watched
                                ? "bg-emerald-500/20 text-emerald-300"
                                : "bg-white/[0.06] text-neutral-300 hover:text-white"
                            }`}
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={isResolving}
                          onClick={() => handleWatchOnVsmov(item)}
                          className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-[#E50914] hover:brightness-110 text-[11px] font-bold text-white cursor-pointer disabled:opacity-60"
                        >
                          {isResolving ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Play className="w-3 h-3 fill-white" />
                          )}
                          Xem VSMOV
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          {chartData && chartData.total_pages > 1 && (
            <div className="flex items-center justify-center gap-3 pt-4">
              <button
                type="button"
                disabled={pageNum <= 1 || loading}
                onClick={() => {
                  setPageNum((p) => Math.max(1, p - 1));
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-white cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
              >
                <ChevronLeft className="w-4 h-4" />
                Trang trước
              </button>

              <span className="text-xs font-semibold text-neutral-300 px-3">
                Trang {pageNum} / {chartData.total_pages}
              </span>

              <button
                type="button"
                disabled={pageNum >= chartData.total_pages || loading}
                onClick={() => {
                  setPageNum((p) => p + 1);
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-white cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
              >
                Trang sau
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Right Column: Chart Insights + Popular Charts (matching IMDb screenshot) */}
        <aside className="space-y-6">
          {/* Chart insights */}
          <div className="rounded-2xl bg-[#16141a]/90 border border-white/[0.08] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <span className="w-1 h-5 rounded-full bg-amber-400" />
              <h2 className="text-base font-bold text-white">Chart insights</h2>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-neutral-300">
                  Điểm TB bảng xếp hạng
                </span>
                <span className="inline-flex items-center gap-1 font-bold text-white">
                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                  {insights.chartAvg ? insights.chartAvg.toFixed(1) : "—"}
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full rounded-full bg-sky-500"
                  style={{
                    width: `${
                      insights.chartAvg
                        ? Math.min(100, (insights.chartAvg / 10) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-neutral-300">
                  Điểm TB của bạn ({insights.totalRatedCount} phim)
                </span>
                <span className="inline-flex items-center gap-1 font-bold text-sky-300">
                  <Star className="w-3.5 h-3.5 fill-sky-400 text-sky-400" />
                  {insights.pageMyAvg ? insights.pageMyAvg.toFixed(1) : "—"}
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full rounded-full bg-amber-400"
                  style={{
                    width: `${
                      insights.pageMyAvg
                        ? Math.min(100, (insights.pageMyAvg / 10) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          </div>

          {/* Popular Charts Switcher */}
          <div className="rounded-2xl bg-[#16141a]/90 border border-white/[0.08] p-5 space-y-3.5">
            <div className="flex items-center gap-2">
              <span className="w-1 h-5 rounded-full bg-[#E50914]" />
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                  Khám phá thêm
                </p>
                <h2 className="text-base font-bold text-white leading-tight">
                  Bảng xếp hạng phổ biến
                </h2>
              </div>
            </div>

            <div className="space-y-2">
              {CHART_DEFINITIONS.map((def) => {
                const Icon = def.icon;
                const active = def.id === activeChart;
                return (
                  <button
                    key={def.id}
                    type="button"
                    onClick={() => switchChart(def.id)}
                    className={`w-full text-left p-3 rounded-xl border transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                      active
                        ? "bg-white/[0.12] border-amber-400/50 text-white"
                        : "bg-white/[0.03] hover:bg-white/[0.08] border-white/[0.06] text-neutral-300"
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">
                        {def.title}
                      </p>
                      <p className="text-[11px] text-neutral-400 truncate mt-0.5">
                        {def.shortTitle}
                      </p>
                    </div>
                    <div
                      className={`p-2 rounded-lg shrink-0 ${
                        active
                          ? "bg-amber-400 text-black"
                          : "bg-white/[0.06] text-neutral-300"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      </div>

      {/* Candidate Picker Modal when multiple VSMOV matches exist */}
      {pickerState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPickerState(null);
          }}
        >
          <div className="w-full max-w-lg rounded-2xl glass-panel border border-white/15 p-5 space-y-4 shadow-[0_24px_64px_rgba(0,0,0,0.8)]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">
                  Chọn đúng bản phim trên VSMOV
                </h3>
                <p className="text-xs text-neutral-400 mt-0.5">
                  Tìm thấy {pickerState.candidates.length} kết quả gần khớp cho{" "}
                  <strong className="text-neutral-200">
                    {pickerState.item.title}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerState(null)}
                className="p-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-neutral-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto space-y-2 pr-1">
              {pickerState.candidates.map((cand) => {
                const thumb = pickPosterUrl(cand.poster_url, cand.thumb_url);
                return (
                  <button
                    key={cand.slug}
                    type="button"
                    onClick={() => {
                      setPickerState(null);
                      onOpenDetail(cand.slug);
                    }}
                    className="w-full flex items-center gap-3 p-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-left transition-colors cursor-pointer"
                  >
                    <div className="w-11 aspect-[2/3] rounded-lg overflow-hidden bg-black/40 shrink-0">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={cand.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-neutral-600">
                          <Film className="w-4 h-4" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-white truncate">
                        {cand.name}
                      </p>
                      <p className="text-[11px] text-neutral-400 truncate">
                        {cand.origin_name} {cand.year ? `(${cand.year})` : ""}
                      </p>
                    </div>
                    <ExternalLink className="w-4 h-4 text-neutral-400 shrink-0" />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
