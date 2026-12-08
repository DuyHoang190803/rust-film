import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { useI18n } from "../i18n";
import { flushWorkspace } from "../services/workspace";

export function UpdateNotice({ hidden }: { hidden: boolean }) {
  const { t } = useI18n();
  const [update, setUpdate] = useState<Update | null>(null);
  const [status, setStatus] = useState<"available" | "downloading" | "installing" | "error">("available");
  const [progress, setProgress] = useState<number>();

  useEffect(() => {
    if (!isTauri()) return;

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const available = await check({ timeout: 12_000 });
        if (cancelled) {
          await available?.close();
          return;
        }
        setUpdate(available);
      } catch (error) {
        console.debug("VSMOV update check failed", error);
      }
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => () => {
    if (update) void update.close().catch(console.debug);
  }, [update]);

  if (!update || hidden) return null;
  const busy = status === "downloading" || status === "installing";

  async function install(available: Update) {
    setStatus("downloading");
    setProgress(undefined);
    let total = 0;
    let downloaded = 0;

    try {
      await available.download((event) => {
        if (event.event === "Started") total = event.data.contentLength ?? 0;
        if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          if (total > 0) setProgress(Math.min(100, Math.floor((downloaded / total) * 100)));
        }
      }, { timeout: 180_000 });
      setStatus("installing");
      await flushWorkspace();
      await available.install({ restartAfterInstall: true });
    } catch (error) {
      console.error("VSMOV update failed", error);
      setStatus("error");
    }
  }

  return (
    <aside className="fixed bottom-20 right-6 z-50 w-80 max-w-[calc(100vw-3rem)] rounded-2xl glass-panel p-4 text-white shadow-lg">
      <p role="status" className="text-sm font-semibold">
        {t("update.available", { version: update.version })}
      </p>
      <p className="mt-1 text-sm text-zinc-300" role={status === "error" ? "alert" : undefined}>
        {status === "downloading" ? t("update.downloading") :
          status === "installing" ? t("update.installing") :
          status === "error" ? t("update.failed") : t("update.restart")}
      </p>
      {status === "downloading" && (
        <div className="mt-3 flex items-center gap-2">
          <progress value={progress} max={100} aria-label={t("update.downloading")} className="w-full accent-[#E50914]" />
          {progress !== undefined && <span className="text-xs tabular-nums">{progress}%</span>}
        </div>
      )}
      {!busy && (
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={() => setUpdate(null)} className="rounded-lg px-3 py-2 text-sm hover:bg-white/10">
            {t("update.later")}
          </button>
          <button type="button" onClick={() => void install(update)} className="rounded-lg bg-[#C90711] px-3 py-2 text-sm font-semibold hover:bg-[#DB0A15]">
            {t(status === "error" ? "common.retry" : "update.install")}
          </button>
        </div>
      )}
    </aside>
  );
}
