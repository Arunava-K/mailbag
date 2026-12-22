import type { Stats } from "@/lib/api";
import { fmtNum, longDay, shortDay } from "@/lib/format";
import { sumDays } from "./days";

/** "Dec 11 to today", "Dec 11" */
export function spanLabel(stats: Stats, from: number, to: number): string {
  const { series } = stats;
  if (from === to) return shortDay(series[from].day);
  return `${shortDay(series[from].day)} to ${to === series.length - 1 ? "today" : shortDay(series[to].day)}`;
}

/**
 * Everything the headline block says about the days [from, to].
 * `everyone` is the number of signups ever, which tells whether anything predates the series.
 */
export function headline(stats: Stats, from: number, to: number, picked: boolean, everyone: number) {
  const { series } = stats;
  const n = to - from + 1;
  const last = series.length - 1;
  const t = sumDays(series, from, to);
  const label = !picked
    ? `Confirmed, last ${n} days`
    : n > 1
      ? spanLabel(stats, from, to)
      : from === last
        ? "Today"
        : longDay(series[from].day);

  const comparison = () => {
    if (picked && n === 1) {
      if (!t.signups) return "No signups";
      if (t.pending) return `${fmtNum(t.pending)} still pending`;
      return t.unsubscribed ? "None pending" : "Everyone confirmed";
    }
    const beforeSeries = everyone > sumDays(series, 0, last).signups;
    if (!beforeSeries && !sumDays(series, 0, from - 1).signups) return t.signups ? "Since the first signup" : "No signups yet";
    let prior: number;
    if (from - n >= 0 || !beforeSeries) prior = sumDays(series, from - n, from - 1).confirmed;
    else if (from === 0 && to === last) prior = stats.prev_period.confirmed;
    else return "Too far back to compare";
    const d = t.confirmed - prior;
    return d === 0 ? `Same as the ${n} days before` : `${fmtNum(Math.abs(d))} ${d > 0 ? "more" : "fewer"} than the ${n} days before`;
  };

  return {
    label,
    totals: t,
    comparison: comparison(),
    rate: t.signups ? `${Math.round((t.confirmed / t.signups) * 100)}%` : "–",
  };
}
