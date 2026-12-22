import type { SeriesDay } from "@/lib/api";

/** Totals of a run of days (inclusive indices into the daily series). */
export function sumDays(series: SeriesDay[], from: number, to: number) {
  const t = { confirmed: 0, pending: 0, unsubscribed: 0, signups: 0 };
  for (let i = Math.max(0, from); i <= to && i < series.length; i++) {
    const d = series[i];
    t.confirmed += d.confirmed;
    t.pending += d.pending;
    t.unsubscribed += d.unsubscribed;
  }
  t.signups = t.confirmed + t.pending + t.unsubscribed;
  return t;
}
