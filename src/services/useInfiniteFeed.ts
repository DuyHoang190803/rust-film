import { useCallback, useEffect, useRef, useState } from "react";
import { getWorkspace, setWorkspace } from "./workspace";

export interface FeedPage<T> {
  items: T[];
  totalPages: number;
  totalItems: number;
}

interface FeedState<T> extends FeedPage<T> {
  page: number;
  loading: boolean;
  error: string | null;
}

export function useInfiniteFeed<T>(
  key: string,
  fetchPage: (page: number) => Promise<FeedPage<T>>,
  itemKey: (item: T) => string,
  enabled = true,
  legacyPage = 1,
) {
  const [snapshot, setSnapshot] = useState<{key: string; state: FeedState<T>} | null>(null);
  const active = useRef<{key: string; state: FeedState<T>} | null>(null);
  const previousKey = useRef<string | undefined>(undefined);
  const adapters = useRef({ fetchPage, itemKey });
  adapters.current = { fetchPage, itemKey };
  const sentinel = useRef<HTMLDivElement>(null);
  const goal = Math.max(legacyPage, getWorkspace("feed.depth:" + key, 1));

  const loadNext = useCallback(async () => {
    const job = active.current;
    if (!job || job.key !== key || job.state.loading || job.state.page >= job.state.totalPages) return;
    const page = job.state.page + 1;
    const { fetchPage, itemKey } = adapters.current;
    job.state = { ...job.state, loading: true, error: null };
    setSnapshot({ ...job });
    try {
      const next = await fetchPage(page);
      if (active.current !== job) return;
      const known = new Set(job.state.items.map(itemKey));
      const items = [...job.state.items];
      for (const item of next.items) {
        const id = itemKey(item);
        if (!known.has(id)) { known.add(id); items.push(item); }
      }
      job.state = { ...next, items, page, loading: false, error: null };
      if (page > getWorkspace("feed.depth:" + key, 1)) setWorkspace("feed.depth:" + key, page);
    } catch (error) {
      if (active.current !== job) return;
      job.state = { ...job.state, loading: false, error: typeof error === "string" ? error : "" };
    }
    setSnapshot({ ...job });
  }, [key]);

  useEffect(() => {
    if (!enabled) return;
    if (previousKey.current !== undefined && previousKey.current !== key) {
      document.getElementById("root")?.scrollTo(0, 0);
    }
    previousKey.current = key;
    const job = {key, state: {items: [], page: 0, totalPages: 1, totalItems: 0, loading: false, error: null}};
    active.current = job;
    void loadNext();
    return () => { if (active.current === job) active.current = null; };
  }, [enabled, key, loadNext]);

  const state = snapshot?.key === key ? snapshot.state : null;
  const hasMore = enabled && Boolean(state && state.page < state.totalPages);
  useEffect(() => {
    if (!hasMore || !state || state.loading || state.error !== null) return;
    if (state.page > 0 && state.page < goal) {
      void loadNext();
      return;
    }
    if (!sentinel.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) void loadNext();
    }, {root: document.getElementById("root"), rootMargin: "0px 0px 140px"});
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [goal, hasMore, loadNext, state]);

  return { state, hasMore, loadNext, sentinel };
}
