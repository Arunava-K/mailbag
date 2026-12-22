import type { BulkAction, BulkResult } from "@/lib/api";

const done: Record<BulkAction, string> = { confirm: "confirmed", resend: "resent", delete: "deleted" };

/**
 * "18 resent · 2 already confirmed". Failures are grouped by the API's error text; unsent emails
 * share one entry, since their reasons can differ by recipient. `kind` is "err" when nothing
 * succeeded or any email didn't go out.
 */
export function summarizeBulk(action: BulkAction, r: BulkResult): { msg: string; kind: "ok" | "err" } {
  const parts: string[] = [];
  if (r.ok > 0) parts.push(`${r.ok} ${done[action]}`);
  const byError = new Map<string, number>();
  const unsent = r.failed.filter((f) => f.code);
  if (unsent.length) parts.push(`${unsent.length} not sent: ${unsent[0].error}`);
  for (const f of r.failed) if (!f.code) byError.set(f.error, (byError.get(f.error) ?? 0) + 1);
  for (const [err, n] of byError) parts.push(`${n} ${err}`);
  if (parts.length === 0) parts.push("Nothing to do");
  return { msg: parts.join(" · "), kind: unsent.length || (r.ok === 0 && r.failed.length > 0) ? "err" : "ok" };
}
