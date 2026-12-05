import {
  Bookmark,
  Compass,
  Film,
  Flame,
  Home,
  Settings,
  Sparkles,
  Trophy,
  Tv,
} from "lucide-react";
import type { AppPage } from "../types/movie";
import { useI18n } from "../i18n";

interface SidebarProps {
  currentPage: AppPage;
  hidden?: boolean;
  onNavigate: (page: AppPage) => void;
}

export function Sidebar({
  currentPage,
  hidden = false,
  onNavigate,
}: SidebarProps) {
  const { t } = useI18n();
  if (hidden) return null;

  const primaryItems: Array<{
    key: string;
    label: string;
    icon: typeof Home;
    active: boolean;
    onClick: () => void;
  }> = [
    {
      key: "home",
      label: t("nav.home"),
      icon: Home,
      active: currentPage.name === "home",
      onClick: () => onNavigate({ name: "home" }),
    },
    {
      key: "series",
      label: t("nav.series"),
      icon: Tv,
      active:
        currentPage.name === "browse" &&
        currentPage.params.kind === "list" &&
        currentPage.params.slug === "phim-bo",
      onClick: () =>
        onNavigate({
          name: "browse",
          title: t("browse.title.series"),
          params: { kind: "list", slug: "phim-bo", page: 1, limit: 24 },
        }),
    },
    {
      key: "movies",
      label: t("nav.movies"),
      icon: Film,
      active:
        currentPage.name === "browse" &&
        currentPage.params.kind === "list" &&
        currentPage.params.slug === "phim-le",
      onClick: () =>
        onNavigate({
          name: "browse",
          title: t("browse.title.movies"),
          params: { kind: "list", slug: "phim-le", page: 1, limit: 24 },
        }),
    },
    {
      key: "anime",
      label: t("nav.anime"),
      icon: Sparkles,
      active:
        currentPage.name === "browse" &&
        currentPage.params.kind === "genre" &&
        currentPage.params.slug === "hoat-hinh",
      onClick: () =>
        onNavigate({
          name: "browse",
          title: t("browse.title.anime"),
          params: { kind: "genre", slug: "hoat-hinh", page: 1, limit: 24 },
        }),
    },
    {
      key: "explore",
      label: t("nav.explore"),
      icon: Compass,
      active:
        currentPage.name === "browse" &&
        !(
          (currentPage.params.kind === "list" &&
            (currentPage.params.slug === "phim-bo" ||
              currentPage.params.slug === "phim-le" ||
              currentPage.params.slug === "subteam")) ||
          (currentPage.params.kind === "genre" &&
            (currentPage.params.slug === "hoat-hinh" ||
              currentPage.params.slug === "hanh-dong" ||
              currentPage.params.slug === "co-trang")) ||
          (currentPage.params.kind === "country" &&
            currentPage.params.slug === "han-quoc")
        ),
      onClick: () =>
        onNavigate({
          name: "browse",
          title: t("browse.title.explore"),
          params: { kind: "list", slug: "subteam", page: 1, limit: 24 },
        }),
    },
    {
      key: "charts",
      label: t("nav.charts"),
      icon: Trophy,
      active: currentPage.name === "charts",
      onClick: () => onNavigate({ name: "charts" }),
    },
    {
      key: "mylist",
      label: t("nav.mylist"),
      icon: Bookmark,
      active: currentPage.name === "mylist",
      onClick: () => onNavigate({ name: "mylist" }),
    },
  ];

  const quickCollections: Array<{
    key: string;
    label: string;
    subtitle: string;
    active: boolean;
    onClick: () => void;
  }> = [
    {
      key: "subteam",
      label: t("browse.title.subteam"),
      subtitle: t("browse.subtitle.subteam"),
      active:
        currentPage.name === "browse" &&
        currentPage.params.kind === "list" &&
        currentPage.params.slug === "subteam",
      onClick: () =>
        onNavigate({
          name: "browse",
          title: t("browse.title.subteam"),
          params: { kind: "list", slug: "subteam", page: 1, limit: 24 },
        }),
    },
    {
      key: "action",
      label: t("browse.short.action"),
      subtitle: t("browse.subtitle.action"),
      active:
        currentPage.name === "browse" &&
        currentPage.params.kind === "genre" &&
        currentPage.params.slug === "hanh-dong",
      onClick: () =>
        onNavigate({
          name: "browse",
          title: t("browse.title.action"),
          params: { kind: "genre", slug: "hanh-dong", page: 1, limit: 24 },
        }),
    },
    {
      key: "historical",
      label: t("browse.short.historical"),
      subtitle: t("browse.subtitle.historical"),
      active:
        currentPage.name === "browse" &&
        currentPage.params.kind === "genre" &&
        currentPage.params.slug === "co-trang",
      onClick: () =>
        onNavigate({
          name: "browse",
          title: t("browse.title.historical"),
          params: { kind: "genre", slug: "co-trang", page: 1, limit: 24 },
        }),
    },
    {
      key: "korea",
      label: t("browse.title.korea"),
      subtitle: t("browse.subtitle.korea"),
      active:
        currentPage.name === "browse" &&
        currentPage.params.kind === "country" &&
        currentPage.params.slug === "han-quoc",
      onClick: () =>
        onNavigate({
          name: "browse",
          title: t("browse.title.korea"),
          params: { kind: "country", slug: "han-quoc", page: 1, limit: 24 },
        }),
    },
  ];

  return (
    <aside className="fixed top-0 left-0 bottom-0 z-40 w-16 lg:w-56 glass-sidebar flex flex-col select-none">
      {/* Brand Header (draggable window handle) */}
      <div
        data-tauri-drag-region
        className="h-14 px-3 lg:px-5 flex items-center gap-2.5 border-b border-white/[0.06] shrink-0"
      >
        <button
          type="button"
          onClick={() => onNavigate({ name: "home" })}
          className="flex items-center gap-2.5 cursor-pointer group"
          title="VSMOV"
        >
          <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#E50914] to-[#f97316] flex items-center justify-center text-white font-black text-base shadow-[0_0_20px_rgba(229,9,20,0.45)] shrink-0">
            V
          </span>
          <span className="hidden lg:inline text-white font-extrabold text-lg tracking-tight">
            VS<span className="text-[#E50914]">MOV</span>
          </span>
        </button>
      </div>

      {/* Primary Navigation */}
      <nav className="flex-1 overflow-y-auto px-2.5 lg:px-3 py-4 space-y-6">
        <div className="space-y-1">
          {primaryItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={item.onClick}
                title={item.label}
                className={`w-full flex items-center justify-center lg:justify-start gap-3 px-2.5 lg:px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 cursor-pointer border ${
                  item.active
                    ? "glass-active-nav text-white font-semibold"
                    : "border-transparent text-neutral-400 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    item.active ? "text-[#ff4d4d]" : ""
                  }`}
                />
                <span className="hidden lg:inline truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Curated Quick Collections */}
        <div className="hidden lg:block space-y-2 pt-3 border-t border-white/[0.06]">
          <p className="px-3 text-[10px] font-bold uppercase tracking-widest text-neutral-500">
            {t("nav.collections")}
          </p>
          <div className="space-y-1">
            {quickCollections.map((col) => (
              <button
                key={col.key}
                type="button"
                onClick={col.onClick}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-left transition-all duration-150 cursor-pointer border ${
                  col.active
                    ? "glass-active-nav text-white"
                    : "border-transparent text-neutral-300 hover:bg-white/[0.05] hover:text-white"
                }`}
              >
                <span className="w-7 h-7 rounded-lg bg-white/[0.07] border border-white/[0.08] flex items-center justify-center shrink-0">
                  <Flame
                    className={`w-3.5 h-3.5 ${
                      col.active ? "text-[#fb923c]" : "text-neutral-400"
                    }`}
                  />
                </span>
                <div className="min-w-0">
                  <span className="block text-xs font-semibold truncate">
                    {col.label}
                  </span>
                  <span className="block text-[10px] text-neutral-500 truncate">
                    {col.subtitle}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </nav>

      {/* Pinned Footer Settings */}
      <div className="p-2.5 lg:p-3 border-t border-white/[0.06] shrink-0">
        <button
          type="button"
          onClick={() => onNavigate({ name: "settings" })}
          title={t("nav.settingsTooltip")}
          className={`w-full flex items-center justify-center lg:justify-start gap-3 px-2.5 lg:px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 cursor-pointer border ${
            currentPage.name === "settings"
              ? "glass-active-nav text-white font-semibold"
              : "border-transparent text-neutral-400 hover:text-white hover:bg-white/[0.06]"
          }`}
        >
          <Settings
            className={`w-4 h-4 shrink-0 ${
              currentPage.name === "settings" ? "text-[#ff4d4d]" : ""
            }`}
          />
          <span className="hidden lg:inline">{t("nav.settings")}</span>
        </button>
      </div>
    </aside>
  );
}
