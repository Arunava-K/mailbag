import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { btnClass } from "./Btn";

const HOLD_MS = 1100;

/**
 * Destructive action guarded by a press-and-hold instead of a dialog: red fills the button
 * while pressed (pointer, or Space/Enter held), and `onHold` runs when it is full.
 * Assistive tech can't hold: it sends a bare click, which calls `onFallback` so the caller
 * can ask with a ConfirmDialog instead.
 */
export function HoldButton({
  label,
  onHold,
  onFallback,
  disabled,
  className,
}: {
  label: string;
  onHold: () => void;
  onFallback: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<number | null>(null);
  const latest = useRef(onHold);
  latest.current = onHold;

  const cancel = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  const start = () => {
    if (timer.current !== null || disabled) return;
    setHolding(true);
    timer.current = window.setTimeout(() => {
      cancel();
      latest.current();
    }, HOLD_MS);
  };

  useEffect(() => cancel, []);
  useEffect(() => {
    if (disabled) cancel();
  }, [disabled]);

  return (
    <button
      type="button"
      disabled={disabled}
      onPointerDown={(e) => {
        if (e.button === 0) start();
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onBlur={cancel}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === "Escape") return cancel();
        if (e.key !== " " && e.key !== "Enter") return;
        // no synthetic click, so onFallback stays for assistive tech
        e.preventDefault();
        if (!e.repeat) start();
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") e.preventDefault();
        cancel();
      }}
      onClick={(e) => {
        if (e.detail === 0) onFallback();
      }}
      className={cn(
        btnClass({ variant: "danger" }),
        "relative touch-none overflow-hidden select-none [-webkit-touch-callout:none]",
        holding && "scale-[.97]",
        className,
      )}
    >
      {label}
      <span
        aria-hidden
        data-motion="keep"
        className={cn(
          "absolute inset-0 flex items-center justify-center gap-1.5 bg-danger text-on-danger transition-[clip-path]",
          holding ? "duration-[1100ms] ease-linear [clip-path:inset(0)]" : "duration-200 ease-out [clip-path:inset(0_100%_0_0)]",
        )}
      >
        {label}
      </span>
    </button>
  );
}
