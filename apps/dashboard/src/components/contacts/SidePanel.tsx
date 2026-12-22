import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MutableRefObject, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useMediaQuery } from "@/hooks/use-media-query";
import { isTyping } from "@/lib/keys";
import { project, rubberband, spring } from "@/lib/spring";

/** What the person just did, so the next open, swap or close knows how to move. Consumed once. */
export interface PanelIntent {
  /** a click or a drag: slide. Anything else (keyboard, links, history) is instant. */
  pointer?: boolean;
  /** opened from the keyboard: focus moves into the panel */
  keyboard?: boolean;
  /** px per second the finger or mouse was moving when it let go */
  velocity?: number;
}

/** Another modal is on top, so keys belong to it. */
const otherDialog = () => document.querySelector('[role="dialog"]:not([data-side-panel]), [role="alertdialog"]') !== null;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const FOCUSABLE = 'button:not(:disabled), a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

export const focusSidePanel = () => document.querySelector<HTMLElement>("[data-side-panel]")?.focus({ preventScroll: true });

/**
 * From 768px a floating panel on the right, non-modal; below that a modal bottom sheet.
 * Both follow the pointer 1:1 while dragged and settle on a spring. It stays on screen,
 * with its last children, until it has finished leaving.
 */
export function SidePanel({
  open,
  contentKey,
  label,
  intent,
  onClose,
  onEscape,
  returnFocus,
  children,
}: {
  open: boolean;
  /** changes when the panel shows something else */
  contentKey: string;
  label: string;
  intent: MutableRefObject<PanelIntent>;
  onClose: () => void;
  /** return false to leave the panel open (something else took the Esc) */
  onEscape: () => boolean;
  /** where focus goes when the panel closes while holding it */
  returnFocus: () => HTMLElement | null;
  children: ReactNode;
}) {
  const sheet = !useMediaQuery("(min-width: 768px)");
  const [present, setPresent] = useState(open);
  const panel = useRef<HTMLElement | null>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const before = useRef<HTMLElement | null>(null);
  if (open && !present) {
    before.current = document.activeElement as HTMLElement | null;
    setPresent(true);
  }

  const live = useRef({ open, sheet, onClose, onEscape, returnFocus });
  live.current = { open, sheet, onClose, onEscape, returnFocus };

  /** how far it has to travel to be fully off screen */
  const span = () => {
    const el = panel.current;
    return el ? (live.current.sheet ? el.offsetHeight : el.offsetWidth) + 16 : 0;
  };
  const [motion] = useState(() =>
    spring(0, (v) => {
      const el = panel.current;
      if (!el) return;
      const bottom = live.current.sheet;
      el.style.transform = v === 0 ? "" : bottom ? `translate3d(0,${v}px,0)` : `translate3d(${v}px,0,0)`;
      if (scrim.current) scrim.current.style.opacity = String(1 - Math.min(1, Math.max(0, v / span())));
    }),
  );

  const was = useRef({ open: false, mounted: false, key: "" });
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) {
      was.current.mounted = false;
      was.current.open = false;
      return;
    }
    const prev = was.current;
    was.current = { open, mounted: true, key: contentKey };
    const { pointer, keyboard, velocity } = intent.current;
    const bottom = live.current.sheet;

    if (open && !prev.open) {
      intent.current = {};
      if (pointer && !reducedMotion()) {
        // reopened while still leaving: carry on from where it is
        if (!prev.mounted) motion.set(span());
        motion.to(0, { response: bottom ? 0.42 : 0.34 });
      } else {
        motion.set(0);
        if (reducedMotion()) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
      }
      if (keyboard || bottom) el.focus({ preventScroll: true });
    } else if (open && prev.key !== contentKey) {
      intent.current = {};
      // the focused button may have gone with the old contact
      if (keyboard || document.activeElement === document.body) {
        if (keyboard || bottom || prev.open) el.focus({ preventScroll: true });
      }
    } else if (!open && prev.open) {
      intent.current = {};
      if (el.contains(document.activeElement) || document.activeElement === document.body) {
        const to = live.current.returnFocus() ?? before.current;
        if (to?.isConnected && to !== document.body) to.focus({ preventScroll: true });
        else (document.activeElement as HTMLElement | null)?.blur();
      }
      const gone = () => setPresent(false);
      if (pointer && !reducedMotion()) motion.to(span(), { response: 0.3, velocity, onRest: gone });
      else {
        motion.set(span());
        gone();
      }
    }
  }, [open, present, contentKey, intent, motion]);

  // Crossing 768px changes the axis: drop any offset rather than carry it over.
  const shape = useRef(sheet);
  useLayoutEffect(() => {
    if (shape.current === sheet) return;
    shape.current = sheet;
    motion.set(0);
    if (panel.current) panel.current.style.transform = "";
    if (scrim.current) scrim.current.style.opacity = "1";
    if (!live.current.open) setPresent(false);
  }, [sheet, motion]);

  useEffect(() => () => motion.stop(), [motion]);

  // The sheet is modal: everything behind it is inert. Toasts and dialogs live outside this frame.
  useLayoutEffect(() => {
    if (!open || !sheet) return;
    const behind = [...(document.getElementById("main")?.parentElement?.children ?? [])].filter(
      (el): el is HTMLElement => el instanceof HTMLElement && !el.inert,
    );
    behind.forEach((el) => (el.inert = true));
    return () => behind.forEach((el) => (el.inert = false));
  }, [open, sheet]);

  // lets the toast step aside (see index.css)
  useEffect(() => {
    if (!open || sheet) return;
    document.documentElement.dataset.panelOpen = "";
    return () => void delete document.documentElement.dataset.panelOpen;
  }, [open, sheet]);

  useEffect(() => {
    if (!open) return;
    const h = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || otherDialog()) return;
      const box = e.target instanceof HTMLInputElement && e.target.type === "checkbox";
      if (!box && isTyping(e)) return;
      if (live.current.onEscape()) e.preventDefault();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open]);

  /* ---------- drag to dismiss ---------- */
  const drag = useRef<{ x: number; y: number; start: number; from: number; on: boolean; seen: [number, number][] } | null>(null);

  const begin = (x: number, y: number) => {
    drag.current = live.current.open ? { x, y, start: 0, from: 0, on: false, seen: [] } : null;
  };
  /** true while the panel is being dragged */
  const follow = (x: number, y: number, t: number) => {
    const g = drag.current;
    if (!g) return false;
    const bottom = live.current.sheet;
    const along = bottom ? y - g.y : x - g.x;
    if (!g.on) {
      const across = bottom ? x - g.x : y - g.y;
      if (Math.hypot(along, across) < 8) return false;
      if (Math.abs(across) > Math.abs(along)) {
        drag.current = null;
        return false;
      }
      g.on = true;
      g.start = along;
      g.from = motion.value;
      motion.stop();
    }
    let v = g.from + along - g.start;
    if (v < 0) v = rubberband(v, span());
    motion.set(v);
    g.seen.push([t, along]);
    if (g.seen.length > 6) g.seen.shift();
    return true;
  };
  const release = () => {
    const g = drag.current;
    drag.current = null;
    if (!g?.on) return;
    const a = g.seen[0];
    const b = g.seen[g.seen.length - 1];
    const v = a && b && b[0] > a[0] && performance.now() - b[0] < 80 ? ((b[1] - a[1]) / (b[0] - a[0])) * 1000 : 0;
    if (motion.value + project(v) > span() * 0.45) {
      intent.current = { pointer: true, velocity: Math.max(v, 0) };
      live.current.onClose();
    } else motion.to(0, { response: 0.34, damping: Math.abs(v) > 200 ? 0.8 : 1, velocity: v });
  };
  const gesture = useRef({ begin, follow, release });
  gesture.current = { begin, follow, release };

  // Touch on the sheet: the content scrolls, and dragging it down from the top dismisses.
  // Pointer events can't do both (the browser cancels them once it scrolls), so this is touch events.
  useEffect(() => {
    const el = panel.current;
    if (!el || !sheet) return;
    let claimed = false;
    let at = { x: 0, y: 0 };
    let scroller: Element | null = null;
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      const target = e.target as Element;
      claimed = false;
      drag.current = null;
      if (e.touches.length > 1 || target.closest("button, a, input, select, textarea")) return;
      at = { x: t.clientX, y: t.clientY };
      scroller = target.closest("pre, [data-panel-scroll]");
      gesture.current.begin(at.x, at.y);
    };
    const move = (e: TouchEvent) => {
      if (!drag.current) return;
      const t = e.touches[0];
      if (!claimed) {
        const dx = t.clientX - at.x;
        const dy = t.clientY - at.y;
        if (!dx && !dy) return;
        const scrolls = scroller && scroller.scrollHeight > scroller.clientHeight + 1;
        if (Math.abs(dx) > Math.abs(dy) || (scrolls && (scroller!.scrollTop > 0 || dy < 0))) {
          drag.current = null;
          return;
        }
        claimed = true;
      }
      if (e.cancelable) e.preventDefault();
      gesture.current.follow(t.clientX, t.clientY, e.timeStamp);
    };
    const end = () => gesture.current.release();
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, [present, sheet]);

  const onPointerDown = (e: PointerEvent) => {
    // buttons act, and the email, values and raw JSON stay selectable
    if (e.button || (sheet && e.pointerType === "touch") || (e.target as Element).closest("button, a, input, select, textarea, h2, dd, pre, [data-selectable]")) return;
    begin(e.clientX, e.clientY);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!drag.current || (sheet && e.pointerType === "touch")) return;
    // the button came up outside before the drag started
    if (!drag.current.on && !e.buttons) return void (drag.current = null);
    const already = drag.current.on;
    if (follow(e.clientX, e.clientY, e.timeStamp) && !already) e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerEnd = (e: PointerEvent) => {
    if (!(sheet && e.pointerType === "touch")) release();
  };

  const trap = (e: KeyboardEvent<HTMLElement>) => {
    if (!sheet || e.key !== "Tab") return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent);
    const edge = e.shiftKey ? items[0] : items[items.length - 1];
    if (document.activeElement !== edge && document.activeElement !== e.currentTarget) return;
    e.preventDefault();
    (e.shiftKey ? items[items.length - 1] : items[0])?.focus();
  };

  if (!present) return null;
  const Tag = sheet ? "div" : "aside";
  return createPortal(
    <>
      {sheet && (
        <div
          ref={scrim}
          aria-hidden
          onClick={() => {
            intent.current = { pointer: true };
            onClose();
          }}
          className={open ? "side-scrim" : "side-scrim pointer-events-none"}
        />
      )}
      <Tag
        ref={(el: HTMLElement | null) => {
          panel.current = el;
        }}
        data-side-panel
        role={sheet ? "dialog" : undefined}
        aria-modal={sheet || undefined}
        aria-label={label}
        tabIndex={-1}
        inert={!open}
        className="side-panel"
        onKeyDown={trap}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        {sheet && <div aria-hidden className="side-grab" />}
        {children}
      </Tag>
    </>,
    document.body,
  );
}
