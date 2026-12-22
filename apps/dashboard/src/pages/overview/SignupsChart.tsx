import { useEffect, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { SeriesDay } from "@/lib/api";
import { fmtNum, shortDay } from "@/lib/format";
import { spring, type Spring } from "@/lib/spring";
import { sumDays } from "./days";

/** indices into the series: where the selection started and where it ends now */
export type DayRange = [anchor: number, head: number];

const NS = "http://www.w3.org/2000/svg";
const AXIS = 24;
const ZOOM = { response: 0.42 };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The round number under half the peak, so two steps of it fill the plot at any scale. */
function gridStep(peak: number): number {
  const half = peak / 2;
  const mag = 10 ** Math.floor(Math.log10(Math.max(1, half)));
  let step = 1;
  for (const m of [1, 2, 2.5, 3, 4, 5, 6, 8]) {
    const v = m * mag;
    if (Number.isInteger(v) && v <= half) step = v;
  }
  return step;
}

const axisLabel = (v: number) => (v >= 1000 ? `${v / 1000}k` : `${v}`);

function barPath(x: number, y: number, w: number, h: number, r: number): string {
  if (h <= 0) return "";
  r = Math.min(r, w / 2, h);
  return `M${x} ${y + h}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h}Z`;
}

interface GridLine {
  line: SVGLineElement;
  text: SVGTextElement;
  on: boolean;
}

/**
 * Signups per day as one strip that always ends today. Changing the range zooms the strip,
 * so bars are never swapped. Geometry is drawn straight to the DOM from springs; React only
 * renders the empty shapes. Hover to inspect, drag or Shift+arrows to select days.
 */
export function SignupsChart({
  series,
  range,
  hover,
  selection,
  onHover,
  onSelect,
  summary,
}: {
  series: SeriesDay[];
  range: number;
  hover: number | null;
  selection: DayRange | null;
  onHover: (i: number | null) => void;
  onSelect: (s: DayRange | null) => void;
  /** what the headline currently says, read out as the slider's value */
  summary: string;
}) {
  const n = series.length;
  const shown = Math.min(range, n);
  const first = n - shown;
  const peak = useMemo(() => {
    let max = 0;
    for (let i = first; i < n; i++) max = Math.max(max, series[i].confirmed + series[i].pending);
    return max;
  }, [series, first, n]);
  const yTarget = Math.max(1, peak * 1.06);
  const empty = useMemo(() => sumDays(series, first, n - 1).signups === 0, [series, first, n]);
  const picked = selection ?? (hover !== null ? ([hover, hover] as DayRange) : null);
  const from = picked ? Math.min(...picked) : first;
  const to = picked ? Math.max(...picked) : n - 1;

  const root = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const live = useRef({ series, shown, selection });
  live.current = { series, shown, selection };
  const view = useRef({ days: shown, ymax: yTarget, width: 0, height: 0, left: 0, right: 0 });
  const springs = useRef<{ x: Spring; y: Spring } | null>(null);
  const grid = useRef(new Map<number, GridLine>());
  const applied = useRef(shown);
  const drag = useRef<{ day: number; x: number; mouse: boolean; moved: boolean } | null>(null);

  const draw = useRef(() => {});
  draw.current = () => {
    const el = svg.current;
    const { series, shown, selection } = live.current;
    const { days, ymax, width, height, left, right } = view.current;
    if (!el || !width) return;
    const n = series.length;
    const base = height - AXIS;
    const w = width - left - right;
    const slot = w / days;
    const bar = Math.min(20, Math.max(2, slot * 0.48));
    const tall = (v: number) => (v > 0 ? Math.max(1.5, (v / ymax) * (base - 6)) : 0);
    const end = left + w;

    el.querySelectorAll<SVGGElement>("g[data-day]").forEach((g, i) => {
      const cx = end - (n - i - 0.5) * slot;
      const visible = cx > -slot;
      g.style.display = visible ? "" : "none";
      if (!visible) return;
      const d = series[i];
      const x = cx - bar / 2;
      const confirmed = tall(d.confirmed);
      const pending = tall(d.pending);
      const radius = Math.min(5, bar * 0.28);
      // days leaving on the left fade out instead of being cut
      g.setAttribute("fill-opacity", `${clamp((cx + slot / 2 - left) / slot, 0, 1)}`);
      const [c, p] = g.children;
      c.setAttribute("d", barPath(x, base - confirmed, bar, confirmed, pending ? Math.min(radius, 2) : radius));
      p.setAttribute("d", pending ? barPath(x, base - confirmed - pending - (confirmed ? 2 : 0), bar, pending, radius) : "");
    });

    grid.current.forEach(({ line, text, on }, v) => {
      const y = Math.round(base - (v / ymax) * (base - 6));
      line.setAttribute("x1", `${left}`);
      line.setAttribute("x2", `${end}`);
      line.setAttribute("y1", `${y}`);
      line.setAttribute("y2", `${y}`);
      text.setAttribute("x", `${end + (right < 22 ? 4 : 6)}`);
      text.setAttribute("y", `${y + 4}`);
      line.style.opacity = text.style.opacity = on && y > 14 ? "1" : "0";
    });

    const floor = el.querySelector("[data-base]")!;
    floor.setAttribute("x1", `${left}`);
    floor.setAttribute("x2", `${end}`);
    floor.setAttribute("y1", `${base + 0.5}`);
    floor.setAttribute("y2", `${base + 0.5}`);

    const band = el.querySelector<SVGRectElement>("[data-band]")!;
    band.style.display = selection ? "" : "none";
    if (selection) {
      const x0 = end - (n - Math.min(...selection)) * slot;
      band.setAttribute("x", `${x0}`);
      band.setAttribute("width", `${end - (n - 1 - Math.max(...selection)) * slot - x0}`);
      band.setAttribute("height", `${base}`);
    }

    // Date labels, placed from today backwards: one that would touch its neighbour stays off.
    const every = shown <= 7 ? 1 : shown <= 30 ? 7 : 21;
    const taken: [number, number][] = [];
    const hidden: [HTMLElement, number, number][] = [];
    for (const span of labels.current!.children as HTMLCollectionOf<HTMLElement>) {
      const ago = Number(span.dataset.ago);
      const cx = end - (ago + 0.5) * slot;
      const size = span.offsetWidth;
      const x = clamp(cx - size / 2, left, Math.max(left, end - size));
      const last = taken[taken.length - 1];
      const on = ago % every === 0 && ago < shown - (shown <= 7 ? 0 : 1) && cx > left - 1 && (!last || x + size + 4 <= last[0]);
      span.style.transform = `translateX(${x}px)`;
      span.toggleAttribute("data-on", on);
      if (on) taken.push([x, x + size]);
      else hidden.push([span, x, x + size]);
    }
    // a label on its way out must not fade across one that is staying
    for (const [span, a, b] of hidden) span.toggleAttribute("data-gone", taken.some(([c, d]) => a < d + 4 && b > c - 4));
  };

  useLayoutEffect(() => {
    const el = root.current!;
    const x = spring(Math.log(view.current.days), (v) => {
      view.current.days = Math.exp(v);
      draw.current();
    }, 0.0004);
    const y = spring(view.current.ymax, (v) => {
      view.current.ymax = v;
      draw.current();
    }, 0.01);
    springs.current = { x, y };
    const measure = () => {
      const pad = parseFloat(getComputedStyle(el).getPropertyValue("--page-x")) || 20;
      Object.assign(view.current, { width: el.clientWidth, height: el.clientHeight, left: pad });
      draw.current();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    void document.fonts.ready.then(() => draw.current());
    return () => {
      observer.disconnect();
      x.stop();
      y.stop();
    };
  }, []);

  // Gridlines, the right gutter and the zoom targets follow the range and the data.
  useLayoutEffect(() => {
    const layer = svg.current!.querySelector("[data-grid]")!;
    const step = gridStep(peak);
    const values = peak > 0 ? [step, step * 2] : [];
    grid.current.forEach((g, v) => {
      if (values.includes(v)) return;
      if (g.on) g.on = false;
      else {
        g.line.remove();
        g.text.remove();
        grid.current.delete(v);
      }
    });
    for (const v of values) {
      let g = grid.current.get(v);
      if (!g) {
        const line = layer.appendChild(document.createElementNS(NS, "line"));
        const text = layer.appendChild(document.createElementNS(NS, "text"));
        line.setAttribute("class", "ov-grid");
        text.textContent = axisLabel(v);
        line.style.opacity = text.style.opacity = "0";
        line.getBoundingClientRect(); // so the first opacity change transitions
        grid.current.set(v, (g = { line, text, on: true }));
      }
      g.on = true;
    }
    const chars = Math.max(0, ...values.map((v) => axisLabel(v).length));
    view.current.right = Math.max(view.current.left, chars * 6.5 + 8);

    const s = springs.current!;
    if (applied.current !== shown) {
      applied.current = shown;
      s.x.to(Math.log(shown), ZOOM);
    }
    s.y.to(yTarget, ZOOM);
    draw.current();
  }, [shown, peak, yTarget, series]);

  useLayoutEffect(() => draw.current(), [selection]);

  useEffect(() => {
    // the pointer can be released outside the window without any event reaching the chart
    const lost = () => (drag.current = null);
    window.addEventListener("blur", lost);
    return () => window.removeEventListener("blur", lost);
  }, []);

  const dayAt = (e: PointerEvent) => {
    const { days, width, left, right } = view.current;
    const slot = (width - left - right) / days;
    const x = e.clientX - root.current!.getBoundingClientRect().left;
    return clamp(Math.floor(n - (width - right - x) / slot), first, n - 1);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const day = dayAt(e);
    drag.current = { day, x: e.clientX, mouse: e.pointerType === "mouse", moved: false };
    if (!drag.current.mouse) {
      onHover(day);
      onSelect(null);
    }
  };
  const onPointerMove = (e: PointerEvent) => {
    const day = dayAt(e);
    const d = drag.current;
    if (d?.mouse && ((selection && d.moved) || Math.abs(e.clientX - d.x) > 6)) {
      d.moved = true;
      if (selection?.[0] !== d.day || selection[1] !== day) onSelect([d.day, day]);
      return;
    }
    if (hover !== day) onHover(day);
  };
  const onPointerEnd = () => {
    const d = drag.current;
    if (!d) return;
    if (d.mouse && !d.moved && selection) onSelect(null);
    if (!d.mouse) onHover(null);
    drag.current = null;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, Home: -n, End: n }[e.key];
    if (e.key === "Escape" && (selection || hover !== null)) {
      onSelect(null);
      onHover(null);
    } else if (step && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const move = (v: number) => clamp(v + step, first, n - 1);
      if (e.shiftKey) {
        const s: DayRange = selection ?? [hover ?? n - 1, hover ?? n - 1];
        onSelect([s[0], move(s[1])]);
      } else {
        onSelect(null);
        onHover(move(hover ?? (selection ? selection[1] : Math.abs(step) === 1 && step > 0 ? n - 1 : n)));
      }
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // the days that can carry a date label: the last week, then every seventh
  const ticks = useMemo(() => {
    const out: { ago: number; text: string }[] = [];
    for (let ago = 0; ago < n; ago++)
      if (ago < 7 || ago % 7 === 0) out.push({ ago, text: ago === 0 ? "Today" : shortDay(series[n - 1 - ago].day) });
    return out;
  }, [series, n]);

  useLayoutEffect(() => draw.current(), [ticks]);

  return (
    <>
      <div
        ref={root}
        className="ov-chart"
        role="slider"
        tabIndex={0}
        aria-label="Signups per day"
        aria-valuemin={first}
        aria-valuemax={n - 1}
        aria-valuenow={clamp(to, first, n - 1)}
        aria-valuetext={summary}
        data-picked={picked ? "" : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onPointerLeave={() => !drag.current && onHover(null)}
        onBlur={() => !drag.current && onHover(null)}
        onKeyDown={onKeyDown}
      >
        <svg ref={svg} aria-hidden>
          <rect data-band className="ov-band" y="0" rx="7" />
          <g data-grid />
          <line data-base className="ov-grid" />
          {series.map((d, i) => (
            <g key={d.day} data-day data-on={picked && i >= from && i <= to ? "" : undefined}>
              <path className="ov-confirmed" />
              <path className="ov-pending" />
            </g>
          ))}
        </svg>
        <div ref={labels} className="ov-dates" aria-hidden>
          {ticks.map((t) => (
            <span key={t.ago} data-ago={t.ago}>
              {t.text}
            </span>
          ))}
        </div>
        {empty && <p className="ov-nothing">No signups in the last {shown} days</p>}
      </div>
      <table className="sr-only">
        <caption>Signups per day, last {shown} days</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Confirmed</th>
            <th scope="col">Still pending</th>
          </tr>
        </thead>
        <tbody>
          {series.slice(first).map((d) => (
            <tr key={d.day}>
              <th scope="row">{shortDay(d.day)}</th>
              <td>{fmtNum(d.confirmed)}</td>
              <td>{fmtNum(d.pending)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
