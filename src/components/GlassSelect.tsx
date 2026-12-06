import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { useI18n } from "../i18n";

export interface GlassSelectOption {
  value: string;
  label: string;
}

interface GlassSelectProps {
  value: string;
  options: GlassSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  menuClassName?: string;
  disabled?: boolean;
}

export function GlassSelect({
  value,
  options,
  onChange,
  placeholder,
  ariaLabel,
  className = "",
  menuClassName = "",
  disabled = false,
}: GlassSelectProps) {
  const { t } = useI18n();
  const resolvedPlaceholder = placeholder ?? t("common.select");
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const keyboardOpen = useRef(false);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    if (keyboardOpen.current) {
      keyboardOpen.current = false;
      (rootRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]') ??
        rootRef.current?.querySelector<HTMLButtonElement>('[role="option"]'))?.focus();
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  const selected = options.find((o) => o.value === value);

  return (
    <div ref={rootRef} className={`relative ${className}`} onKeyDown={(event) => {
      if (open && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp" || (open && ["Home", "End"].includes(event.key))) {
        event.preventDefault();
        if (!open) { keyboardOpen.current = true; setOpen(true); return; }
        const items = Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []);
        const current = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
          Math.max(0, Math.min(items.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)));
        items[next]?.focus();
      }
    }}>
      <button
        type="button"
        ref={trigger}
        aria-label={ariaLabel ? `${ariaLabel}: ${selected?.label ?? resolvedPlaceholder}` : undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={`w-full inline-flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer border disabled:opacity-50 disabled:pointer-events-none ${
          open
            ? "bg-white/[0.12] border-[#E50914]/55 text-white"
            : "bg-white/[0.06] hover:bg-white/[0.11] border-white/[0.1] text-neutral-100"
        }`}
      >
        <span className="truncate">{selected?.label ?? resolvedPlaceholder}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-neutral-400 shrink-0 transition-transform duration-150 ${
            open ? "rotate-180 text-white" : ""
          }`}
        />
      </button>

      {open && (
        <div
          id={menuId}
          role="listbox"
          aria-label={ariaLabel ?? selected?.label ?? resolvedPlaceholder}
          className={`absolute left-0 mt-1.5 min-w-full w-max max-w-[260px] rounded-2xl bg-[#16131c]/95 backdrop-blur-xl border border-white/[0.12] shadow-[0_18px_48px_rgba(0,0,0,0.8)] max-h-68 overflow-y-auto p-1.5 z-50 ${menuClassName}`}
        >
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value + opt.label}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                  trigger.current?.focus();
                }}
                className={`w-full text-left px-2.5 py-2 rounded-xl text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer border ${
                  active
                    ? "bg-gradient-to-r from-[#E50914]/30 to-[#f97316]/15 border-[#E50914]/40 text-white font-semibold"
                    : "border-transparent text-neutral-300 hover:bg-white/[0.08] hover:text-white"
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {active && (
                  <Check className="w-3.5 h-3.5 text-[#ff5a5f] shrink-0" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
