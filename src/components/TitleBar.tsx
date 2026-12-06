import { useWorkspace } from "../services/workspace";
import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Copy,
  Minus,
  Search,
  Square,
  X,
} from "lucide-react";
import type { AppPage, MovieSummary } from "../types/movie";
import { useI18n } from "../i18n";
import { tauriApi } from "../services/tauriApi";

interface TitleBarProps {
  currentPage: AppPage;
  scrolled: boolean;
  hidden?: boolean;
  recentSearches: string[];
  continueWatching: MovieSummary[];
  onPlayRecent: (slug: string) => void;
  onSearchSubmit: (keyword: string) => void;
}

export function TitleBar({
  currentPage,
  scrolled,
  hidden = false,
  onSearchSubmit, recentSearches, continueWatching, onPlayRecent,
}: TitleBarProps) {
  const { lang, t } = useI18n();
  const [searchText, setSearchText] = useWorkspace("search.draft", "");
  const [searchOpen, setSearchOpen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<number | null>(null);

  useEffect(() => {
    const win = getCurrentWindow();
    win.isMaximized().then(setIsMaximized).catch(() => {});
    const unlistenPromise = win.onResized(() => {
      win.isMaximized().then(setIsMaximized).catch(() => {});
    });
    return () => {
      unlistenPromise.then((u) => u()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (hidden) return;
      if (
        (e.ctrlKey && e.key.toLowerCase() === "k") ||
        (e.key === "/" && document.activeElement?.tagName !== "INPUT")
      ) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [hidden]);

  const handleSearchChange = (val: string) => {
    setSearchText(val);
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    const trimmed = val.trim();
    if (trimmed.length >= 2) {
      debounceRef.current = window.setTimeout(() => {
        onSearchSubmit(trimmed);
      }, 350);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchText.trim();
    if (trimmed) {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      onSearchSubmit(trimmed);
    }
  };

  if (hidden) return null;

  const win = getCurrentWindow();

  return (
    <header
      data-tauri-drag-region
      className={`fixed top-0 right-0 left-16 lg:left-56 z-30 h-14 px-5 lg:px-8 flex items-center justify-between gap-4 select-none transition-colors duration-300 ${
        scrolled || currentPage.name !== "home"
          ? "glass-topbar"
          : "bg-gradient-to-b from-[#0c0b0e]/85 via-[#0c0b0e]/40 to-transparent"
      }`}
    >
      {/* Frosted Glass Search Pill */}
      <form
        onFocus={() => setSearchOpen(true)}
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false); }}
        onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setSearchOpen(false); inputRef.current?.blur(); } }}
        onSubmit={handleFormSubmit}
        className="relative flex items-center w-64 sm:w-80 md:w-96"
      >
        <div className="w-full flex items-center rounded-full glass-pill px-3.5 py-1.5 focus-within:border-[#E50914]/50 transition-colors">
          <Search className="w-4 h-4 text-neutral-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={searchText}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder={t("titlebar.searchPlaceholder")}
            className="bg-transparent text-xs sm:text-sm text-white placeholder-neutral-400 outline-none px-2.5 w-full"
          />
          {searchText && (
            <button
              type="button"
              onClick={() => {
                setSearchText("");
                inputRef.current?.focus();
              }}
              className="text-neutral-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        {searchOpen && (recentSearches.length > 0 || continueWatching.length > 0) && (
          <div className="absolute top-full mt-2 inset-x-0 glass-panel rounded-xl p-2 shadow-xl">
            {recentSearches.length > 0 && <p className="px-2 py-1 text-xs text-neutral-400">{lang === "vi" ? "Tìm kiếm gần đây" : "Recent searches"}</p>}
            {recentSearches.map((keyword) => <button type="button" key={keyword} className="block w-full px-2 py-1.5 rounded text-left text-sm hover:bg-white/10" onClick={() => { setSearchText(keyword); onSearchSubmit(keyword); setSearchOpen(false); }}>{keyword}</button>)}
            {continueWatching.length > 0 && <p className="px-2 py-1 mt-1 text-xs text-neutral-400">{t("home.continueWatching")}</p>}
            {continueWatching.map((movie) => <button type="button" key={movie.slug} className="block w-full px-2 py-1.5 rounded text-left text-sm hover:bg-white/10" onClick={() => { onPlayRecent(movie.slug); setSearchOpen(false); }}>{lang === "en" ? movie.origin_name || movie.name : movie.name}</button>)}
          </div>
        )}
      </form>

      {/* Drag spacer */}
      <div data-tauri-drag-region className="flex-1 h-full" />

      {/* Native-feeling Windows Controls */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => win.minimize().catch(() => {})}
          className="w-8 h-8 flex items-center justify-center text-neutral-300 hover:text-white hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
          title={t("titlebar.minimize")}
        >
          <Minus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onPointerEnter={() => tauriApi.prepareWindowMotion("maximize")}
          onPointerDown={() => tauriApi.prepareWindowMotion("maximize")}
          onClick={() => void tauriApi.toggleAnimatedMaximize().catch(console.error)}
          className="w-8 h-8 flex items-center justify-center text-neutral-300 hover:text-white hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
          title={isMaximized ? t("titlebar.restore") : t("titlebar.maximize")}
        >
          {isMaximized ? (
            <Copy className="w-3.5 h-3.5" />
          ) : (
            <Square className="w-3.5 h-3.5" />
          )}
        </button>
        <button
          type="button"
          onClick={() => win.close().catch(() => {})}
          className="w-8 h-8 flex items-center justify-center text-neutral-300 hover:text-white hover:bg-[#E50914] rounded-lg transition-colors cursor-pointer"
          title={t("titlebar.close")}
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
}
