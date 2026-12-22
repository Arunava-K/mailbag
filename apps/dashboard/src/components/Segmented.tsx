import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  /** faint count after the label */
  count?: number | string;
}

const item = "flex h-7 items-center justify-center gap-[5px] whitespace-nowrap rounded-[7px] px-[11px] font-[530] max-sm:px-2 max-[22.5rem]:px-1.5";

/**
 * Pill toggle group (radiogroup semantics, arrow keys move selection).
 * The thumb is a second, "selected-looking" copy of the labels clipped to the current
 * option, so label colour changes exactly at the thumb's edge. It slides on click only:
 * first paint, resizes and keyboard moves jump.
 * `<Segmented ariaLabel="Range" value={r} onChange={setR} options={[{value:"7",label:"7d"},…]} />`
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  stretch,
  collapseCounts,
  className,
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (v: T) => void;
  ariaLabel: string;
  /** fill the row, sharing the width between the options */
  stretch?: boolean;
  /** hide the counts on phones, where the labels need the room */
  collapseCounts?: boolean;
  className?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const slide = useRef(false);
  const index = options.findIndex((o) => o.value === value);

  const place = useRef(() => {});
  place.current = () => {
    const el = root.current;
    const over = thumb.current;
    const b = refs.current[index];
    if (!el || !over || !el.clientWidth) return;
    const left = b ? b.offsetLeft - 2 : 0;
    const right = b ? el.clientWidth - 4 - left - b.offsetWidth : el.clientWidth;
    const clip = `inset(0px ${right}px 0px ${left}px round 7px)`;
    // Untouched when nothing moved, so an unrelated re-render can't cut a slide short.
    if (over.dataset.clip === clip) return;
    over.style.transition = slide.current ? "" : "none";
    over.style.clipPath = over.dataset.clip = clip;
    slide.current = false;
  };

  useLayoutEffect(() => place.current());
  useEffect(() => {
    const observer = new ResizeObserver(() => place.current());
    for (const el of [root.current, ...refs.current]) if (el) observer.observe(el);
    return () => observer.disconnect();
  }, [options.length]);

  const onKey = (e: KeyboardEvent, i: number) => {
    const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const n = (i + d + options.length) % options.length;
    onChange(options[n].value);
    refs.current[n]?.focus();
  };

  const content = (o: SegmentedOption<T>, countClass: string) => (
    <>
      {o.label}
      {o.count !== undefined && (
        <small className={cn("text-[11.5px] font-medium tabular", countClass, collapseCounts && "max-sm:hidden")}>{o.count}</small>
      )}
    </>
  );

  return (
    <div
      ref={root}
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn("relative rounded-[9px] bg-fill p-0.5 select-none", stretch ? "flex" : "inline-flex", className)}
    >
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          onClick={(e) => {
            slide.current = e.detail > 0;
            onChange(o.value);
          }}
          onKeyDown={(e) => onKey(e, i)}
          className={cn(item, "text-muted-foreground", stretch && "flex-auto")}
        >
          {content(o, "text-faint")}
        </button>
      ))}
      <div
        ref={thumb}
        aria-hidden
        className="pointer-events-none absolute inset-0.5 flex bg-thumb transition-[clip-path] duration-[240ms] ease-out [clip-path:inset(0_100%_0_0)]"
      >
        {options.map((o) => (
          <span key={o.value} className={cn(item, "text-foreground", stretch && "flex-auto")}>
            {content(o, "text-muted-foreground")}
          </span>
        ))}
      </div>
    </div>
  );
}
