import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Database,
  Globe,
  Loader2,
  RotateCcw,
  Save,
  Trash2,
  Wifi,
  XCircle,
} from "lucide-react";
import type { ApiTestResult, UserData } from "../types/movie";
import { tauriApi } from "../services/tauriApi";

const DEFAULT_API_BASE_URL = "https://vsmov.com/api";

interface SettingsPageProps {
  userData: UserData;
  onUserDataChange: (next: UserData) => void;
  onBaseUrlApplied: () => void;
}

export function SettingsPage({
  userData,
  onUserDataChange,
  onBaseUrlApplied,
}: SettingsPageProps) {
  const [urlInput, setUrlInput] = useState(userData.settings.api_base_url);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [testResult, setTestResult] = useState<ApiTestResult | null>(null);
  const [saveMessage, setSaveMessage] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  useEffect(() => {
    setUrlInput(userData.settings.api_base_url);
  }, [userData.settings.api_base_url]);

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    setSaveMessage(null);
    try {
      const res = await tauriApi.testApiConnection(urlInput);
      setTestResult(res);
      if (res.ok && res.normalized_url) {
        setUrlInput(res.normalized_url);
      }
    } catch (err) {
      setTestResult({
        ok: false,
        normalized_url: urlInput,
        latency_ms: 0,
        sample_count: 0,
        error: typeof err === "string" ? err : "Không thể kiểm tra kết nối.",
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (targetUrl?: string) => {
    const raw = targetUrl ?? urlInput;
    setSaving(true);
    setSaveMessage(null);
    try {
      const next = await tauriApi.updateApiBaseUrl(raw);
      onUserDataChange(next);
      setUrlInput(next.settings.api_base_url);
      setSaveMessage({
        type: "ok",
        text: `Đã lưu Base API URL: ${next.settings.api_base_url} và xóa cache cũ.`,
      });
      onBaseUrlApplied();
    } catch (err) {
      setSaveMessage({
        type: "err",
        text: typeof err === "string" ? err : "Không thể lưu cấu hình URL.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleClearCache = async () => {
    setClearingCache(true);
    setSaveMessage(null);
    try {
      await tauriApi.clearCache();
      setSaveMessage({
        type: "ok",
        text: "Đã xóa toàn bộ bộ nhớ đệm API trong RAM.",
      });
      onBaseUrlApplied();
    } finally {
      setClearingCache(false);
    }
  };

  return (
    <div className="pt-22 pb-16 px-5 lg:px-8 min-h-screen max-w-4xl mx-auto space-y-8">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
          Cài đặt hệ thống
        </h1>
        <p className="text-sm text-neutral-400 mt-1">
          Tùy chỉnh nguồn API phim, kiểm tra kết nối và quản lý bộ nhớ đệm cục bộ.
        </p>
      </div>

      {/* Base API URL Configuration */}
      <section className="rounded-2xl glass-panel p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-lg bg-[#E50914]/15 text-[#E50914]">
            <Globe className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">
              Cấu hình Base API URL
            </h2>
            <p className="text-xs text-neutral-400 mt-0.5 leading-relaxed">
              Nếu tên miền nguồn VSMOV thay đổi, hãy cập nhật đường dẫn gốc API
              tại đây (ví dụ:{" "}
              <code className="px-1.5 py-0.5 rounded bg-black/40 text-neutral-200">
                https://vsmov.com/api
              </code>
              ). Ứng dụng sẽ tự xóa cache và tải dữ liệu mới ngay lập tức.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <label
            htmlFor="api-base-url"
            className="block text-xs font-semibold uppercase tracking-wider text-neutral-400"
          >
            Base API URL hiện tại
          </label>
          <input
            id="api-base-url"
            type="url"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder={DEFAULT_API_BASE_URL}
            className="w-full rounded-lg bg-[#101010] border border-white/15 focus:border-[#E50914] px-4 py-2.5 text-sm text-white outline-none transition-colors font-mono"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={testing || saving}
            onClick={handleTest}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-50 text-xs sm:text-sm font-semibold text-white transition-colors cursor-pointer"
          >
            {testing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Wifi className="w-4 h-4" />
            )}
            Kiểm tra kết nối
          </button>

          <button
            type="button"
            disabled={saving || testing}
            onClick={() => handleSave()}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#E50914] hover:bg-[#f40612] disabled:opacity-50 text-xs sm:text-sm font-bold text-white transition-colors cursor-pointer"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            Lưu & Áp dụng
          </button>

          <button
            type="button"
            disabled={saving || testing}
            onClick={() => {
              setUrlInput(DEFAULT_API_BASE_URL);
              handleSave(DEFAULT_API_BASE_URL);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-transparent border border-white/15 hover:bg-white/10 text-xs sm:text-sm font-medium text-neutral-300 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            Khôi phục mặc định
          </button>
        </div>

        {/* Test result banner */}
        {testResult && (
          <div
            className={`rounded-lg p-3.5 border text-xs sm:text-sm flex items-start gap-2.5 ${
              testResult.ok
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                : "bg-red-500/10 border-red-500/30 text-red-300"
            }`}
          >
            {testResult.ok ? (
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-5 h-5 shrink-0 mt-0.5" />
            )}
            <div>
              {testResult.ok ? (
                <p>
                  Kết nối thành công tới{" "}
                  <span className="font-mono font-semibold">
                    {testResult.normalized_url}
                  </span>{" "}
                  — Độ trễ: <strong>{testResult.latency_ms} ms</strong> (tải
                  thử {testResult.sample_count} phim).
                </p>
              ) : (
                <p>{testResult.error || "Không kết nối được tới API."}</p>
              )}
            </div>
          </div>
        )}

        {/* Save feedback */}
        {saveMessage && (
          <div
            className={`rounded-lg p-3.5 border text-xs sm:text-sm flex items-center gap-2 ${
              saveMessage.type === "ok"
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                : "bg-red-500/10 border-red-500/30 text-red-300"
            }`}
          >
            {saveMessage.type === "ok" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <XCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{saveMessage.text}</span>
          </div>
        )}
      </section>

      {/* Cache & Local Data */}
      <section className="rounded-2xl glass-panel p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-lg bg-white/10 text-neutral-200">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">
              Bộ nhớ đệm & Dữ liệu cục bộ
            </h2>
            <p className="text-xs text-neutral-400 mt-1">
              Đang lưu <strong>{userData.history.length}</strong> phim đã xem và{" "}
              <strong>{userData.favorites.length}</strong> phim trong Danh sách
              của tôi.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={clearingCache}
          onClick={handleClearCache}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs sm:text-sm font-semibold text-white transition-colors cursor-pointer shrink-0"
        >
          <Trash2 className="w-4 h-4" />
          Xóa Cache RAM & Tải lại
        </button>
      </section>
    </div>
  );
}
