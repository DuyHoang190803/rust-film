import { invoke } from "@tauri-apps/api/core";
import { Activity, Search, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";

interface NetworkRow {
  id: number;
  method: string;
  kind: string;
  url: string;
  status: number | null;
  mime: string | null;
  bytes: number | null;
  durationMs: number | null;
  cached: boolean;
  finished: boolean;
  error: string | null;
  requestHeaders: Record<string, string>;
  responseHeaders: Record<string, string>;
}

interface Snapshot {
  revision: number;
  transferredBytes: number;
  rows: NetworkRow[];
}

let captureTransition: Promise<void> = Promise.resolve();
function setCapture(enabled: boolean) {
  const transition = captureTransition.then(() => invoke<void>("set_network_capture", { enabled }));
  captureTransition = transition.catch(() => {});
  return transition;
}

export function usePlayerNetworkCapture(active: boolean) {
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    setError(false);
    void setCapture(true).catch(() => {
      if (!disposed) setError(true);
    });
    return () => {
      disposed = true;
      void setCapture(false).catch(console.error);
    };
  }, [active]);
  return error;
}

function formatBytes(bytes: number | null) {
  if (bytes === null) return "—";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
}

function resourceName(url: string) {
  return url.slice(url.lastIndexOf("/") + 1) || new URL(url).host;
}

export function NetworkPanel({ captureError, onClose }: { captureError: boolean; onClose: () => void }) {
  const { lang } = useI18n();
  const vi = lang === "vi";
  const [snapshot, setSnapshot] = useState<Snapshot>({ revision: 0, transferredBytes: 0, rows: [] });
  const [selected, setSelected] = useState<number | null>(null);
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [error, setError] = useState(false);
  const revision = useRef(0);
  const close = useRef<HTMLButtonElement>(null);

  function applySnapshot(next: Snapshot | null) {
    if (next && next.revision >= revision.current) {
      revision.current = next.revision;
      setSnapshot(next);
    }
  }

  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    close.current?.focus({ preventScroll: true });

    async function poll() {
      try {
        const next = await invoke<Snapshot | null>("network_snapshot", { after: revision.current });
        if (disposed) return;
        applySnapshot(next);
        setError(false);
      } catch {
        if (!disposed) setError(true);
      }
      if (!disposed) timer = window.setTimeout(poll, 600);
    }

    void poll();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, []);

  async function clear() {
    try {
      applySnapshot(await invoke<Snapshot | null>("network_snapshot", { clear: true }));
      setSelected(null);
    } catch {
      setError(true);
    }
  }

  const needle = query.trim().toLowerCase();
  const rows = snapshot.rows.filter((row) =>
    (!needle || `${row.method} ${row.url} ${row.status ?? ""}`.toLowerCase().includes(needle)) &&
    (filter === "all" || (filter === "xhr" && ["XHR", "Fetch"].includes(row.kind)) ||
      (filter === "media" && ["Media", "Manifest"].includes(row.kind)) ||
      (filter === "errors" && (row.error !== null || (row.status ?? 0) >= 400))),
  );
  const detail = snapshot.rows.find((row) => row.id === selected);

  return (
    <aside aria-label={vi ? "Bảng Mạng" : "Network panel"}
      className="flex h-full w-[min(390px,42vw)] shrink-0 flex-col overflow-hidden border-l border-white/10 bg-[#17151b] pt-22 shadow-xl">
      <div className="flex items-center gap-2 px-4 pb-3">
        <Activity aria-hidden="true" className="size-4 text-[#ff7959]" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-bold text-white">{vi ? "Mạng" : "Network"}</h2>
        <button type="button" className="rounded-md p-2 hover:bg-white/10" onClick={() => void clear()}
          title={vi ? "Xóa danh sách" : "Clear requests"} aria-label={vi ? "Xóa danh sách" : "Clear requests"}>
          <Trash2 className="size-4" />
        </button>
        <button type="button" ref={close} className="rounded-md p-2 hover:bg-white/10" onClick={onClose}
          title={vi ? "Đóng bảng (Esc)" : "Close panel (Esc)"} aria-label={vi ? "Đóng bảng Mạng" : "Close Network panel"}>
          <X className="size-4" />
        </button>
      </div>

      <div className="flex items-center gap-2 border-y border-white/10 px-3 py-2">
        <label className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-white/[0.06] px-2">
          <Search aria-hidden="true" className="size-3 shrink-0 text-neutral-400" />
          <input value={query} onChange={(event) => setQuery(event.target.value)}
            aria-label={vi ? "Tìm request" : "Find requests"} placeholder={vi ? "Tìm request" : "Find requests"}
            className="min-w-0 w-full rounded-sm bg-transparent py-1.5 text-xs" />
        </label>
        <select value={filter} onChange={(event) => setFilter(event.target.value)}
          aria-label={vi ? "Loại request" : "Request type"} className="rounded-md bg-[#27242d] px-2 py-1.5 text-xs">
          <option value="all">{vi ? "Tất cả" : "All"}</option>
          <option value="xhr">Fetch / XHR</option>
          <option value="media">Media / Manifest</option>
          <option value="errors">{vi ? "Lỗi" : "Errors"}</option>
        </select>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="sticky top-0 grid grid-cols-[minmax(0,1fr)_3rem_4rem_4rem] gap-2 bg-[#211e27] px-3 py-2 text-[11px] text-neutral-300">
          <span>Request</span><span>HTTP</span><span>{vi ? "Đã tải" : "Transferred"}</span><span>{vi ? "Thời gian" : "Time"}</span>
        </div>
        {captureError || error ? (
          <p role="status" className="px-4 py-5 text-xs text-rose-300">{vi ? "Không đọc được dữ liệu mạng." : "Network data is unavailable."}</p>
        ) : !rows.length && (
          <p className="px-4 py-5 text-xs text-neutral-400">
            {snapshot.rows.length ? (vi ? "Không có request khớp." : "No matching requests.") :
              (vi ? "Chưa có request mới. Nếu tua vào đoạn đã đệm, video có thể phát từ dữ liệu đã tải." : "No new requests yet. Seeking within the buffer can use data already loaded.")}
          </p>
        )}
        {rows.map((row) => (
          <button key={row.id} type="button" aria-pressed={selected === row.id} title={row.url}
            onClick={() => setSelected(row.id)}
            className="grid w-full grid-cols-[minmax(0,1fr)_3rem_4rem_4rem] items-center gap-2 border-b border-white/5 px-3 py-2 text-left text-xs hover:bg-white/[0.06] aria-pressed:bg-[#38262b]">
            <span className="min-w-0">
              <span className="block truncate text-neutral-100">{resourceName(row.url)}</span>
              <span className="block truncate text-[10px] text-neutral-400">{row.method} · {row.kind}</span>
            </span>
            <span className={row.error || (row.status ?? 0) >= 400 ? "text-rose-300" : "text-neutral-200"}>
              {row.status ?? (row.error ? (vi ? "Lỗi" : "Error") : "…")}
            </span>
            <span className="truncate tabular-nums text-neutral-300">{row.cached ? "Cache" : formatBytes(row.bytes)}</span>
            <span className={`tabular-nums ${row.finished ? "text-neutral-300" : "text-[#ff987d]"}`}
              title={row.finished ? undefined : (vi ? "Đang tải" : "Pending")}>
              {row.durationMs === null ? "—" : `${row.durationMs} ms`}
            </span>
          </button>
        ))}
      </div>

      {detail && (
        <div className="max-h-[42%] shrink-0 select-text overflow-y-auto border-t border-white/10 bg-[#201d25] p-3 text-xs">
          <p className="mb-2 break-all font-mono text-neutral-100">{detail.method} {detail.url}</p>
          <p className="mb-2 text-neutral-300">
            {detail.status ?? "—"}
            {!detail.finished && (vi ? " · Đang tải" : " · Pending")}
            {detail.mime && ` · ${detail.mime}`}{detail.error && ` · ${detail.error}`}
          </p>
          {([
            [vi ? "Header gửi đi" : "Request headers", detail.requestHeaders],
            [vi ? "Header nhận về" : "Response headers", detail.responseHeaders],
          ] as const).map(([label, headers]) => (
            <div key={label} className="mt-2">
              <h3 className="font-semibold text-white">{label}</h3>
              <dl className="mt-1 space-y-1 text-neutral-300">
                {Object.entries(headers).map(([name, value]) => (
                  <div key={name} className="grid grid-cols-[7rem_minmax(0,1fr)] gap-2">
                    <dt className="break-all text-neutral-400">{name}</dt><dd className="break-all">{value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      )}
      <p className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 border-t border-white/10 px-3 py-2 text-[11px] text-neutral-400">
        <span>{rows.length}/{snapshot.rows.length} request{vi ? "" : "s"}</span>
        <span className="tabular-nums">
          {vi ? "Đã tải qua mạng" : "Transferred"} {(snapshot.transferredBytes / 1024).toLocaleString(lang, {
            minimumFractionDigits: 1,
            maximumFractionDigits: 1,
          })} KB
        </span>
      </p>
    </aside>
  );
}
