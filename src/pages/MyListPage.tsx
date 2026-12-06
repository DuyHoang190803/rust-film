import { useState } from "react";
import type { FavoriteEntry, FollowedSeries, MovieSummary, UserRatingEntry, WatchHistoryEntry } from "../types/movie";
import { useI18n, episodeLabel } from "../i18n";
import { foldTitle, useWorkspace } from "../services/workspace";
import { formatTimestamp } from "../services/tauriApi";
import { MovieCard } from "../components/MovieCard";
import { GlassSelect } from "../components/GlassSelect";

interface Props {
  favorites: FavoriteEntry[];
  history: WatchHistoryEntry[];
  ratings: Record<string, UserRatingEntry>;
  hiddenHistory: string[];
  favoriteSlugs: Set<string>;
  onOpenDetail: (slug: string) => void;
  onPlayQuick: (slug: string) => void;
  onToggleFavorite: (movie: MovieSummary) => void;
  onRemoveHistory: (slug: string) => void;
  onUnhide: (slug: string) => void;
}

type Collection = { id: string; name: string; slugs: string[]; movies?: Record<string, MovieSummary> };
const NO_COLLECTIONS: Collection[] = [];
const NO_FOLLOWS: Record<string, FollowedSeries> = {};

export function MyListPage({ favorites, history, ratings, hiddenHistory, favoriteSlugs,
  onOpenDetail, onPlayQuick, onToggleFavorite, onRemoveHistory, onUnhide }: Props) {
  const { lang, t } = useI18n();
  const vi = lang === "vi";
  const [status, setStatus] = useWorkspace("library.status", "all");
  const [sort, setSort] = useWorkspace("library.sort", "recent");
  const [selected, setSelected] = useWorkspace("library.collection", "");
  const [collections, setCollections] = useWorkspace("library.collections", NO_COLLECTIONS);
  const [following] = useWorkspace("library.following", NO_FOLLOWS);
  const [newName, setNewName] = useState("");
  const [removed, setRemoved] = useState<Collection | null>(null);
  const collection = collections.find((item) => item.id === selected);
  const all = new Map<string, MovieSummary>();

  for (const item of [...history, ...favorites]) {
    all.set(item.slug, {
      slug: item.slug, id: item.slug, name: item.name, origin_name: item.origin_name,
      poster_url: item.poster_url, thumb_url: item.thumb_url, year: "year" in item ? item.year : null,
      tmdb_type: null, vote_average: null, modified_time: null,
    });
  }
  for (const { movie } of Object.values(following)) all.set(movie.slug, movie);
  for (const item of collections) {
    for (const movie of Object.values(item.movies ?? {})) {
      if (item.slugs.includes(movie.slug) && !all.has(movie.slug)) all.set(movie.slug, movie);
    }
  }

  const rows = Array.from(all.values()).map((movie) => {
    const progress = history.find((item) => item.slug === movie.slug);
    const favorite = favorites.find((item) => item.slug === movie.slug);
    const names = new Set([foldTitle(movie.name), foldTitle(movie.origin_name)]);
    const rating = ratings["vsmov:" + movie.slug] ?? Object.values(ratings).find((entry) => names.has(foldTitle(entry.title)));
    const finished = rating?.watched || Boolean(progress?.duration_secs && progress.position_secs >= progress.duration_secs - 2);
    return { movie, progress, state: finished ? "watched" : progress ? "watching" : "queued",
      score: rating?.user_rating ?? 0, updated: Math.max(progress?.updated_at ?? 0, favorite?.added_at ?? 0, rating?.updated_at ?? 0) };
  }).filter(({movie, state}) => (!collection || collection.slugs.includes(movie.slug)) &&
    (status === "all" || (status === "following" ? Boolean(following[movie.slug]) : state === status)))
    .sort((a,b) => (sort === "score" ? b.score - a.score : 0) || b.updated - a.updated);
  const states = { queued: vi ? "Chưa bắt đầu" : "Not started", watching: vi ? "Đang xem" : "Watching",
    watched: vi ? "Đã xem" : "Watched" };
  const control = "rounded-lg bg-[#242129] border border-white/15 px-3 py-2 text-sm";

  return (
    <main className="pt-20 pb-14 px-5 lg:px-8 space-y-5">
      <h1 className="text-2xl font-bold">{t("mylist.title", {count: rows.length})}</h1>
      <div className="relative z-20 flex flex-wrap gap-2.5 rounded-2xl glass-panel p-3">
        <GlassSelect className="min-w-40" ariaLabel={vi ? "Trạng thái xem" : "Watch status"} value={status} onChange={setStatus}
          options={[{value:"all", label:vi ? "Tất cả" : "All"}, ...Object.entries(states).map(([value,label]) => ({value,label})),
            {value:"following", label:vi ? "Series đang theo dõi" : "Followed series"}]} />
        <GlassSelect className="min-w-40" ariaLabel={vi ? "Sắp xếp" : "Sort"} value={sort} onChange={setSort}
          options={[{value:"recent", label:vi ? "Cập nhật gần nhất" : "Recently updated"}, {value:"score", label:vi ? "Điểm của tôi" : "My rating"}]} />
        <GlassSelect className="min-w-40 max-w-64" ariaLabel={vi ? "Bộ sưu tập" : "Collection"} value={selected} onChange={setSelected}
          options={[{value:"", label:vi ? "Mọi bộ sưu tập" : "All collections"}, ...collections.map((item) => ({value:item.id, label:item.name}))]} />
        {collection && <button className={control} onClick={() => {
          setRemoved(collection);
          setCollections((items) => items.filter((item) => item.id !== collection.id));
          setSelected("");
        }}>{vi ? "Xóa bộ sưu tập" : "Delete collection"}</button>}
      </div>
      <form className="flex flex-wrap gap-2" onSubmit={(event) => {
        event.preventDefault();
        const name = newName.trim();
        if (!name || collections.some((item) => item.name.toLowerCase() === name.toLowerCase())) return;
        const item = {id: crypto.randomUUID(), name, slugs: []};
        setCollections((items) => [...items, item]);
        setNewName("");
      }}>
        <input className={control} maxLength={80} value={newName} onChange={(event) => setNewName(event.target.value)}
          aria-label={vi ? "Tên bộ sưu tập mới" : "New collection name"} placeholder={vi ? "Tên bộ sưu tập mới" : "New collection name"} />
        <button className={control} type="submit">{vi ? "Tạo bộ sưu tập" : "Create collection"}</button>
        {removed && <button className={control} type="button" onClick={() => {
          setCollections((items) => [...items, removed]); setRemoved(null);
        }}>{vi ? "Hoàn tác" : "Undo"}</button>}
      </form>
      {rows.length === 0 && <p className="text-neutral-400">{t("mylist.emptyFavorites")}</p>}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-4">
        {rows.map(({movie, progress, state, score}) => (
          <article key={movie.slug} className="space-y-2 min-w-0">
            <MovieCard movie={movie} isFavorite={favoriteSlugs.has(movie.slug)} onOpenDetail={onOpenDetail}
              onPlayQuick={onPlayQuick} onToggleFavorite={onToggleFavorite}
              subtitleBadge={progress ? episodeLabel(lang, progress.episode_name) + " · " + formatTimestamp(progress.position_secs) : undefined} />
            <p className="text-xs text-neutral-300">{states[state as keyof typeof states]}{score > 0 ? " · " + score + "/10" : ""}</p>
            {following[movie.slug] && <p className="text-xs text-neutral-400">
              {following[movie.slug].airDate ? (vi ? "Lịch phát: " : "Air date: ") + following[movie.slug].airDate : (vi ? "Chưa có lịch phát" : "No air date")}
              {" · "}{following[movie.slug].available ? (vi ? "Đã có trên VSMOV" : "Available on VSMOV") : (vi ? "Chưa có trên VSMOV" : "Unavailable on VSMOV")}
            </p>}
            {collections.length > 0 && <GlassSelect className="w-full" ariaLabel={vi ? "Thêm hoặc bỏ khỏi bộ sưu tập" : "Toggle collection membership"} value=""
              placeholder={vi ? "Bộ sưu tập…" : "Collections…"}
              options={collections.map((item) => ({value:item.id, label:(item.slugs.includes(movie.slug) ? "✓ " : "+ ") + item.name}))}
              onChange={(id) => {
              setCollections((items) => items.map((item) => {
                if (item.id !== id) return item;
                const movies = { ...item.movies };
                if (item.slugs.includes(movie.slug)) {
                  delete movies[movie.slug];
                  return { ...item, movies, slugs: item.slugs.filter((slug) => slug !== movie.slug) };
                }
                movies[movie.slug] = movie;
                return { ...item, movies, slugs: [...item.slugs, movie.slug] };
              }));
            }} />}
            {progress && <div className="flex flex-wrap gap-x-2 text-xs text-neutral-400">
              {hiddenHistory.includes(movie.slug) && <button onClick={() => onUnhide(movie.slug)}>{vi ? "Hiện lại ở trang chủ" : "Show on home"}</button>}
              <button onClick={() => onRemoveHistory(movie.slug)}>{vi ? "Xóa lịch sử" : "Remove history"}</button>
            </div>}
          </article>
        ))}
      </div>
    </main>
  );
}
