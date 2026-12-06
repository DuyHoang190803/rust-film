import type { RefObject } from "react";
import { useI18n } from "../i18n";

interface Props {
  hasMore: boolean;
  loading: boolean;
  error: string | null;
  sentinel: RefObject<HTMLDivElement | null>;
  retry: () => void;
  layout: "posters" | "rows" | "chart";
}

export function FeedTail({ hasMore, loading, error, sentinel, retry, layout }: Props) {
  const { lang, t } = useI18n();
  const vi = lang === "vi";
  const posters = layout !== "rows";
  return (
    <div>
      {loading && <div role="status" aria-label={vi ? "Đang tải thêm" : "Loading more results"}
        className={layout === "posters" ? "mt-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4" : layout === "chart" ? "mt-4 grid grid-cols-2 sm:grid-cols-3 gap-4" : "mt-3 space-y-3"}>
        {Array.from({length: posters ? 6 : 2}, (_, index) => (
          <div key={index} aria-hidden="true" className={`skeleton-shimmer rounded-xl ${posters ? "aspect-[2/3]" : "h-24"}`} />
        ))}
      </div>}
      {error !== null && <div role="status" className="py-6 text-sm text-center text-neutral-300">
        <p>{error || (vi ? "Không tải được kết quả tiếp theo." : "Could not load more results.")}</p>
        <button type="button" className="glass-pill rounded-lg mt-3 px-4 py-2" onClick={retry}>{t("common.retry")}</button>
      </div>}
      {hasMore && <div ref={sentinel} className="h-px" aria-hidden="true" />}
    </div>
  );
}
