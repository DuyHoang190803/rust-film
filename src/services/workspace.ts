import { useCallback, useSyncExternalStore, type SetStateAction } from "react";
import { tauriApi } from "./tauriApi";
import type { AppPage, BrowseParams, EpisodeServer } from "../types/movie";

let values: Record<string, unknown> = {};
const listeners = new Set<() => void>();
let pending: Record<string, unknown> = {};
let timer: number | undefined;
let saving: Promise<void> = Promise.resolve();

export function loadWorkspace(next: Record<string, unknown> = {}) {
  values = { ...next };
  listeners.forEach((listener) => listener());
}

export function flushWorkspace() {
  window.clearTimeout(timer);
  const changes = pending;
  pending = {};
  if (Object.keys(changes).length) {
    saving = saving.catch(() => {}).then(() => tauriApi.saveWorkspace(changes));
  }
  return saving;
}

export function setWorkspace<T>(key: string, value: T) {
  if (Object.is(values[key], value)) return;
  values[key] = value;
  pending[key] = value;
  listeners.forEach((listener) => listener());
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void flushWorkspace().catch(console.error), 180);
}

export function getWorkspace<T>(key: string, fallback: T): T {
  return (values[key] as T | undefined) ?? fallback;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useWorkspace<T>(key: string, fallback: T) {
  const stored = useSyncExternalStore(subscribe, () => values[key] as T | undefined);
  const set = useCallback((value: SetStateAction<T>) => {
    setWorkspace(key, typeof value === "function"
      ? (value as (current: T) => T)(getWorkspace(key, fallback))
      : value);
  }, [key, fallback]);
  return [stored ?? fallback, set] as const;
}

export function browseKey(params: BrowseParams) {
  return [params.kind, params.slug, params.category, params.country, params.year].join(":");
}

export function pageKey(page: AppPage) {
  switch (page.name) {
    case "browse": return `browse:${browseKey(page.params)}`;
    case "search": return `search:${page.keyword.toLowerCase()}`;
    case "detail": return `detail:${page.slug}`;
    default: return page.name;
  }
}

export function foldTitle(text: string) {
  return text.normalize("NFD").replace(/\p{M}+/gu, "").replace(/đ/gi, "d").toLowerCase();
}

export function preferredServer(servers: EpisodeServer[]) {
  const preference = getWorkspace("player.language", "any");
  if (preference === "any") return 0;
  return Math.max(0, servers.findIndex((server) => {
    const name = foldTitle(server.server_name);
    return preference === "dub" ? /thuyet\s*minh|long\s*tieng|dub/.test(name) : /viet\s*sub|phu\s*de/.test(name);
  }));
}
