import { useEffect, useState } from "react";
import { Check, Film, Star, Trash2, X } from "lucide-react";

export interface RatingTarget {
  mediaKey: string;
  tmdbId: number | null;
  imdbId: string | null;
  mediaType: string;
  title: string;
  originalTitle?: string;
  posterUrl: string | null;
  year?: number | null;
  imdbRating?: number | null;
  tmdbRating?: number | null;
  currentRating: number | null;
}

interface RatingModalProps {
  target: RatingTarget | null;
  onClose: () => void;
  onSave: (target: RatingTarget, rating: number | null) => Promise<void> | void;
}

const RATING_LABELS: Record<number, string> = {
  1: "Thảm họa",
  2: "Rất tệ",
  3: "Tệ",
  4: "Dưới trung bình",
  5: "Trung bình",
  6: "Xem được",
  7: "Khá hay",
  8: "Rất hay",
  9: "Xuất sắc",
  10: "Kiệt tác",
};

export function RatingModal({ target, onClose, onSave }: RatingModalProps) {
  const [selected, setSelected] = useState<number>(target?.currentRating ?? 0);
  const [hovered, setHovered] = useState<number>(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSelected(target?.currentRating ?? 0);
    setHovered(0);
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [target, onClose]);

  if (!target) return null;

  const activeScore = hovered > 0 ? hovered : selected;
  const referenceScore = target.imdbRating ?? target.tmdbRating ?? null;
  const referenceLabel = target.imdbRating ? "IMDb" : "TMDB";

  const handleConfirm = async () => {
    if (selected < 1) return;
    setSaving(true);
    try {
      await onSave(target, selected);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    setSaving(true);
    try {
      await onSave(target, null);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-md rounded-2xl glass-panel border border-white/15 p-6 shadow-[0_24px_64px_rgba(0,0,0,0.8)] space-y-5">
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng"
          className="absolute top-4 right-4 p-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-neutral-300 hover:text-white transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Movie Header */}
        <div className="flex items-center gap-4 pr-8">
          <div className="w-16 aspect-[2/3] rounded-xl overflow-hidden bg-[#17141a] border border-white/10 shrink-0">
            {target.posterUrl ? (
              <img
                src={target.posterUrl}
                alt={target.title}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-neutral-600">
                <Film className="w-6 h-6" />
              </div>
            )}
          </div>
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-amber-400">
              Đánh giá của bạn
            </p>
            <h3 className="text-lg font-bold text-white leading-snug line-clamp-2 mt-0.5">
              {target.title}
            </h3>
            <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs text-neutral-400">
              {target.year && <span>{target.year}</span>}
              {referenceScore !== null && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/25 font-semibold">
                  <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                  {referenceLabel} {referenceScore.toFixed(1)}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Interactive 1-10 Stars */}
        <div className="rounded-xl bg-black/35 border border-white/[0.08] p-4 text-center space-y-3">
          <div className="min-h-[2.25rem] flex items-center justify-center gap-2">
            {activeScore > 0 ? (
              <>
                <span className="text-3xl font-extrabold text-amber-400 tabular-nums">
                  {activeScore}
                </span>
                <span className="text-sm text-neutral-400 font-medium">/ 10</span>
                <span className="ml-1 px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/25 text-xs font-semibold text-amber-300">
                  {RATING_LABELS[activeScore]}
                </span>
              </>
            ) : (
              <span className="text-sm text-neutral-400">
                Chọn số sao từ 1 đến 10
              </span>
            )}
          </div>

          <div
            className="flex items-center justify-center gap-1"
            onMouseLeave={() => setHovered(0)}
          >
            {Array.from({ length: 10 }, (_, idx) => {
              const score = idx + 1;
              const filled = score <= activeScore;
              return (
                <button
                  key={score}
                  type="button"
                  onMouseEnter={() => setHovered(score)}
                  onClick={() => setSelected(score)}
                  aria-label={`${score} sao`}
                  className="p-1 rounded-lg hover:scale-110 transition-transform cursor-pointer"
                >
                  <Star
                    className={`w-6 h-6 transition-colors ${
                      filled
                        ? "fill-amber-400 text-amber-400 drop-shadow-[0_0_8px_rgba(251,191,36,0.45)]"
                        : "text-neutral-600 hover:text-neutral-400"
                    }`}
                  />
                </button>
              );
            })}
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center justify-between gap-3">
          {target.currentRating !== null ? (
            <button
              type="button"
              disabled={saving}
              onClick={handleClear}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-red-500/20 border border-white/10 hover:border-red-500/35 text-xs font-semibold text-neutral-300 hover:text-red-300 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Xóa điểm
            </button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-neutral-300 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={selected < 1 || saving}
              onClick={handleConfirm}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-gradient-to-r from-[#E50914] to-[#f97316] text-white text-xs font-bold hover:brightness-110 transition-all cursor-pointer disabled:opacity-45 disabled:pointer-events-none"
            >
              <Check className="w-3.5 h-3.5" />
              Lưu đánh giá
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
