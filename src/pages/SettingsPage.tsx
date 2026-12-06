import { flushWorkspace, loadWorkspace, useWorkspace } from "../services/workspace";
import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Database,
  Globe,
  KeyRound,
  Languages,
  Loader2,
  RotateCcw,
  Save,
  Trash2,
  Wifi,
  XCircle,
} from "lucide-react";
import type {
  ApiTestResult,
  AppLanguage,
  TmdbTestResult,
  UserData,
} from "../types/movie";
import { tauriApi } from "../services/tauriApi";
import { useI18n } from "../i18n";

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
  const { lang, t } = useI18n();
  const vi = lang === "vi";
  const [languagePreference, setLanguagePreference] = useWorkspace("player.language", "any");
  const [autoNext, setAutoNext] = useWorkspace("player.autoNext", true);
  const [backupStatus, setBackupStatus] = useState("");
  const [urlInput, setUrlInput] = useState(userData.settings.api_base_url);
  const [savingLang, setSavingLang] = useState(false);
  const [langError, setLangError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [testResult, setTestResult] = useState<ApiTestResult | null>(null);
  const [saveMessage, setSaveMessage] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const [tmdbKeyInput, setTmdbKeyInput] = useState(
    userData.settings.tmdb_api_key || "",
  );
  const [testingTmdb, setTestingTmdb] = useState(false);
  const [savingTmdb, setSavingTmdb] = useState(false);
  const [tmdbTestResult, setTmdbTestResult] = useState<TmdbTestResult | null>(
    null,
  );
  const [tmdbSaveMessage, setTmdbSaveMessage] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  useEffect(() => {
    setUrlInput(userData.settings.api_base_url);
  }, [userData.settings.api_base_url]);

  useEffect(() => {
    setTmdbKeyInput(userData.settings.tmdb_api_key || "");
  }, [userData.settings.tmdb_api_key]);

  const handleSelectLanguage = async (targetLang: AppLanguage) => {
    if (targetLang === lang || savingLang) return;
    setSavingLang(true);
    setLangError(null);
    try {
      const next = await tauriApi.updateLanguage(targetLang);
      onUserDataChange(next);
    } catch (err) {
      setLangError(
        typeof err === "string" ? err : t("settings.language.error"),
      );
    } finally {
      setSavingLang(false);
    }
  };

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
        error: typeof err === "string" ? err : t("settings.api.testErrorFallback"),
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
        text: t("settings.api.saveOk", { url: next.settings.api_base_url }),
      });
      onBaseUrlApplied();
    } catch (err) {
      setSaveMessage({
        type: "err",
        text: typeof err === "string" ? err : t("settings.api.saveErr"),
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
        text: t("settings.cache.cleared"),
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
          {t("settings.title")}
        </h1>
        <p className="text-sm text-neutral-400 mt-1">
          {t("settings.subtitle")}
        </p>
      </div>

      {/* Language Selector */}
      <section className="rounded-2xl glass-panel p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-lg bg-sky-500/15 text-sky-400">
              <Languages className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">
                {t("settings.language.title")}
              </h2>
              <p className="text-xs text-neutral-400 mt-0.5 leading-relaxed">
                {t("settings.language.desc")}
              </p>
            </div>
          </div>

          <div className="inline-flex items-center gap-2 p-1 rounded-xl bg-black/40 border border-white/10 shrink-0">
            <button
              type="button"
              disabled={savingLang}
              aria-pressed={lang === "vi"}
              onClick={() => handleSelectLanguage("vi")}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold border transition-colors cursor-pointer disabled:opacity-60 ${
                lang === "vi"
                  ? "bg-[#E50914]/20 border-[#E50914]/50 text-white"
                  : "bg-white/[0.06] hover:bg-white/[0.12] border-transparent text-neutral-300"
              }`}
            >
              <span aria-hidden="true">🇻🇳</span>
              <span>Tiếng Việt</span>
            </button>
            <button
              type="button"
              disabled={savingLang}
              aria-pressed={lang === "en"}
              onClick={() => handleSelectLanguage("en")}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold border transition-colors cursor-pointer disabled:opacity-60 ${
                lang === "en"
                  ? "bg-[#E50914]/20 border-[#E50914]/50 text-white"
                  : "bg-white/[0.06] hover:bg-white/[0.12] border-transparent text-neutral-300"
              }`}
            >
              <span aria-hidden="true">🇬🇧</span>
              <span>English</span>
            </button>
          </div>
        </div>

        {langError && (
          <div className="rounded-lg p-3 border bg-red-500/10 border-red-500/30 text-red-300 text-xs flex items-center gap-2">
            <XCircle className="w-4 h-4 shrink-0" />
            <span>{langError}</span>
          </div>
        )}
      </section>

      {/* Base API URL Configuration */}
      <section className="rounded-2xl glass-panel p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-lg bg-[#E50914]/15 text-[#E50914]">
            <Globe className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">
              {t("settings.api.title")}
            </h2>
            <p className="text-xs text-neutral-400 mt-0.5 leading-relaxed">
              {t("settings.api.descPrefix")}{" "}
              <code className="px-1.5 py-0.5 rounded bg-black/40 text-neutral-200">
                https://vsmov.com/api
              </code>
              {t("settings.api.descSuffix")}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <label
            htmlFor="api-base-url"
            className="block text-xs font-semibold uppercase tracking-wider text-neutral-400"
          >
            {t("settings.api.label")}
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
            {t("settings.api.testBtn")}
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
            {t("settings.api.saveBtn")}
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
            {t("settings.api.resetBtn")}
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
                  {t("settings.api.testOk", {
                    url: testResult.normalized_url,
                    ms: testResult.latency_ms,
                    count: testResult.sample_count,
                  })}
                </p>
              ) : (
                <p>{testResult.error || t("settings.api.testFail")}</p>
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

      {/* TMDB API Key Configuration */}
      <section className="rounded-2xl glass-panel p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-lg bg-amber-500/15 text-amber-400">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">
              {t("settings.tmdb.title")}
            </h2>
            <p className="text-xs text-neutral-400 mt-1">
              {t("settings.tmdb.desc")}{" "}
              <span className="font-mono text-neutral-300">
                themoviedb.org/settings/api
              </span>
              .
            </p>
          </div>
        </div>

        <div className="space-y-3">
          <label
            htmlFor="tmdb-key-input"
            className="block text-xs font-semibold uppercase tracking-wider text-neutral-400"
          >
            {t("settings.tmdb.label")}
          </label>
          <input
            id="tmdb-key-input"
            type="password"
            value={tmdbKeyInput}
            onChange={(e) => setTmdbKeyInput(e.target.value)}
            placeholder={t("settings.tmdb.placeholder")}
            className="w-full px-4 py-2.5 rounded-xl bg-black/40 border border-white/15 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-amber-400 transition-colors"
          />

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={testingTmdb || !tmdbKeyInput.trim()}
              onClick={async () => {
                setTestingTmdb(true);
                setTmdbTestResult(null);
                setTmdbSaveMessage(null);
                try {
                  const res = await tauriApi.testTmdbKey(tmdbKeyInput);
                  setTmdbTestResult(res);
                } catch (err) {
                  setTmdbTestResult({
                    ok: false,
                    latency_ms: 0,
                    error:
                      typeof err === "string"
                        ? err
                        : t("settings.tmdb.testErrorFallback"),
                  });
                } finally {
                  setTestingTmdb(false);
                }
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs sm:text-sm font-semibold text-white transition-colors cursor-pointer disabled:opacity-50"
            >
              {testingTmdb ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Wifi className="w-4 h-4" />
              )}
              {t("settings.tmdb.testBtn")}
            </button>

            <button
              type="button"
              disabled={savingTmdb}
              onClick={async () => {
                setSavingTmdb(true);
                setTmdbSaveMessage(null);
                try {
                  const next = await tauriApi.updateTmdbApiKey(tmdbKeyInput);
                  onUserDataChange(next);
                  setTmdbKeyInput(next.settings.tmdb_api_key);
                  setTmdbSaveMessage({
                    type: "ok",
                    text: next.settings.tmdb_api_key
                      ? t("settings.tmdb.saveOk")
                      : t("settings.tmdb.clearedOk"),
                  });
                } catch (err) {
                  setTmdbSaveMessage({
                    type: "err",
                    text:
                      typeof err === "string"
                        ? err
                        : t("settings.tmdb.saveErr"),
                  });
                } finally {
                  setSavingTmdb(false);
                }
              }}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-gradient-to-r from-[#E50914] to-[#f97316] text-xs sm:text-sm font-bold text-white transition-all cursor-pointer disabled:opacity-50"
            >
              {savingTmdb ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              {t("settings.tmdb.saveBtn")}
            </button>
          </div>
        </div>

        {tmdbTestResult && (
          <div
            className={`rounded-lg p-3.5 border text-xs sm:text-sm flex items-start gap-2.5 ${
              tmdbTestResult.ok
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                : "bg-red-500/10 border-red-500/30 text-red-300"
            }`}
          >
            {tmdbTestResult.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <p>
              {tmdbTestResult.ok
                ? t("settings.tmdb.testOk", { ms: tmdbTestResult.latency_ms })
                : t("settings.tmdb.testFail")}
            </p>
          </div>
        )}

        {tmdbSaveMessage && (
          <div
            className={`rounded-lg p-3.5 border text-xs sm:text-sm flex items-center gap-2 ${
              tmdbSaveMessage.type === "ok"
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                : "bg-red-500/10 border-red-500/30 text-red-300"
            }`}
          >
            {tmdbSaveMessage.type === "ok" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <XCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{tmdbSaveMessage.text}</span>
          </div>
        )}
      </section>

      <section className="rounded-2xl glass-panel p-6 space-y-4">
        <h2 className="font-bold">{vi ? "Thói quen xem" : "Playback preferences"}</h2>
        <label className="flex items-center justify-between gap-3 text-sm">
          {vi ? "Ưu tiên bản phát" : "Preferred version"}
          <select className="rounded bg-[#242129] px-3 py-2" value={languagePreference} onChange={(event) => setLanguagePreference(event.target.value)}>
            <option value="any">{vi ? "Mặc định" : "Default"}</option>
            <option value="sub">Vietsub</option>
            <option value="dub">{vi ? "Thuyết minh / Lồng tiếng" : "Dubbed"}</option>
          </select>
        </label>
        <label className="flex items-center gap-3 text-sm">
          <input type="checkbox" checked={autoNext} onChange={(event) => setAutoNext(event.target.checked)} />
          {t("player.autoNext")}
        </label>
      </section>
      <section className="rounded-2xl glass-panel p-6 space-y-3">
        <h2 className="font-bold">{vi ? "Sao lưu / Khôi phục" : "Backup / Restore"}</h2>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <button className="glass-pill rounded-lg px-3 py-2" type="button" onClick={async () => {
            try {
              await flushWorkspace();
              const data = await tauriApi.getUserData();
              const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type: "application/json"}));
              const link = document.createElement("a");
              link.href = url;
              link.download = "vsmov-backup.json";
              link.click();
              setTimeout(() => URL.revokeObjectURL(url), 1500);
            } catch { setBackupStatus(vi ? "Không tạo được bản sao lưu" : "Cannot create backup"); }
          }}>{vi ? "Sao lưu" : "Back up"}</button>
          <label className="glass-pill rounded-lg px-3 py-2">
            {vi ? "Khôi phục" : "Restore"}
            <input className="block mt-2" type="file" accept=".json,application/json" onChange={async (event) => {
              const input = event.currentTarget;
              const file = input.files?.[0];
              input.value = "";
              if (!file) return;
              try {
                if (file.size > 8_000_000) throw new Error("File too large");
                const parsed = JSON.parse(await file.text());
                if (!window.confirm(vi ? "Thay dữ liệu trên máy bằng bản sao lưu này?" : "Replace local data with this backup?")) return;
                await flushWorkspace();
                const next = await tauriApi.restoreBackup(parsed);
                loadWorkspace(next.workspace);
                window.location.reload();
              } catch { setBackupStatus(vi ? "Không khôi phục được bản sao lưu này" : "Cannot restore this backup"); }
            }} />
          </label>
        </div>
        {backupStatus && <p role="status" className="text-sm text-red-300">{backupStatus}</p>}
      </section>

      {/* Cache & Local Data */}
      <section className="rounded-2xl glass-panel p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-lg bg-white/10 text-neutral-200">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">
              {t("settings.cache.title")}
            </h2>
            <p className="text-xs text-neutral-400 mt-1">
              {t("settings.cache.summary", {
                history: userData.history.length,
                favorites: userData.favorites.length,
              })}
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
          {t("settings.cache.clearBtn")}
        </button>
      </section>
    </div>
  );
}
