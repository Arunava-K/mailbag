import { useCallback, useEffect, useRef, useState } from "react";
import { dialogOpen, hasMod, isTyping } from "@/lib/keys";

/**
 * Keyboard cursor over table rows: ↑/↓ (or K/J) move, Home/End jump, Enter opens,
 * X toggles the row's checkbox. Works from anywhere on the page while no field has focus
 * and no dialog is open. Rows get `data-row-index` so the active one is scrolled into view,
 * and focus moves with the cursor when it was already on a row.
 *
 *   const nav = useRowNav({ count: rows.length, onOpen: (i) => open(rows[i]), onToggle: (i) => sel.toggle(id(rows[i])) });
 *   <tr data-row-index={i} data-active={nav.active === i || undefined} …/>
 * `onCursor` reacts to cursor moves (e.g. keep a side panel in sync).
 */
export function useRowNav({
  count,
  onOpen,
  onToggle,
  onCursor,
}: {
  count: number;
  onOpen?: (index: number) => void;
  onToggle?: (index: number) => void;
  onCursor?: (index: number) => void;
}) {
  const [active, setActive] = useState<number | null>(null);

  // keep the cursor inside the list when rows change
  useEffect(() => {
    setActive((a) => (a === null ? null : count === 0 ? null : Math.min(a, count - 1)));
  }, [count]);

  const latest = useRef({ active, onCursor });
  latest.current = { active, onCursor };
  const move = useCallback(
    (to: (a: number | null) => number) => {
      const next = Math.max(0, Math.min(count - 1, to(latest.current.active)));
      latest.current.active = next;
      setActive(next);
      latest.current.onCursor?.(next);
      requestAnimationFrame(() => {
        const row = document.querySelector(`[data-row-index="${next}"]`);
        row?.scrollIntoView({ block: "nearest" });
        if (document.activeElement?.closest("[data-row-index]")) row?.querySelector<HTMLElement>("[data-row-open]")?.focus({ preventScroll: true });
      });
    },
    [count],
  );

  useEffect(() => {
    if (count === 0) return;
    const h = (e: KeyboardEvent) => {
      // a ticked checkbox keeps focus, and is not somewhere you type
      const box = e.target instanceof HTMLInputElement && e.target.type === "checkbox";
      if ((!box && isTyping(e)) || hasMod(e) || e.altKey || dialogOpen()) return;
      const k = e.key;
      if (k === "ArrowDown" || k === "j") move((a) => (a === null ? 0 : a + 1));
      else if (k === "ArrowUp" || k === "k") move((a) => (a === null ? count - 1 : a - 1));
      else if (k === "Home") move(() => 0);
      else if (k === "End") move(() => count - 1);
      else if (k === "Enter" && active !== null && onOpen && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement)) onOpen(active);
      else if (k === "x" && active !== null && onToggle) onToggle(active);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [count, active, move, onOpen, onToggle]);

  return { active, setActive };
}
