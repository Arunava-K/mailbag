import { useEffect, useRef, type ReactNode } from "react";
import { dialogOpen, isTyping } from "@/lib/keys";
import { cn } from "@/lib/utils";
import { IconBtn } from "../Btn";
import { CloseIcon } from "../icons";

/**
 * Floating action bar for selected rows. Render inside a `relative` container (the table area);
 * it rises from the bottom centre, above the tab bar on small screens, and leaves the same way.
 * Esc calls onClear, ahead of anything else listening for it.
 */
export function BulkBar({ count, onClear, children }: { count: number; onClear: () => void; children: ReactNode }) {
  // keeps its last number while it slides out
  const shown = useRef(count);
  if (count > 0) shown.current = count;

  useEffect(() => {
    if (count === 0) return;
    const h = (e: KeyboardEvent) => {
      const box = e.target instanceof HTMLInputElement && e.target.type === "checkbox";
      if (e.key !== "Escape" || (!box && isTyping(e)) || dialogOpen()) return;
      e.preventDefault();
      onClear();
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [count, onClear]);

  return (
    <div className="bulk-dock">
      <div
        role="toolbar"
        aria-label="Bulk actions"
        inert={count === 0}
        className={cn("bulk-bar", count > 0 && "bulk-on")}
      >
        <b role="status" className="mr-2 font-[580] whitespace-nowrap tabular">
          {shown.current} selected
        </b>
        {children}
        <IconBtn label="Clear selection" onClick={onClear} className="rounded-full">
          <CloseIcon />
        </IconBtn>
      </div>
    </div>
  );
}
