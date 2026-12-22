import { forwardRef, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, TriangleAlert } from "lucide-react";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { MailList } from "@/lib/api";
import { fmtNum } from "@/lib/format";
import { cn } from "@/lib/utils";
import { IconBtn } from "../Btn";
import { selectClass } from "../Field";
import { FilterInput } from "../FilterInput";
import { Segmented } from "../Segmented";
import { StatusGlyph } from "../StatusGlyph";
import { PAGE_SIZE, type StatusFilter } from "./useContactsView";

/** Local text state that commits to the URL after a pause, and follows the URL when it changes elsewhere (back button). */
function useDebouncedField(urlValue: string, commit: (v: string) => void, ms = 300) {
  const [draft, setDraft] = useState(urlValue);
  const committed = useRef(urlValue);
  const latest = useRef(commit);
  latest.current = commit;

  useEffect(() => {
    if (urlValue !== committed.current) {
      committed.current = urlValue;
      setDraft(urlValue);
    }
  }, [urlValue]);

  useEffect(() => {
    if (draft === committed.current) return;
    const t = setTimeout(() => {
      committed.current = draft;
      latest.current(draft);
    }, ms);
    return () => clearTimeout(t);
  }, [draft, ms]);

  return [draft, setDraft] as const;
}

/** A filter that is on or off, with how many it would show. */
function Toggle({ on, onToggle, count, title, children }: { on: boolean; onToggle: (on: boolean) => void; count?: number; title: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onToggle(!on)}
      title={title}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[9px] px-2.5 font-[530] whitespace-nowrap transition-transform duration-[140ms] ease-out hover:bg-fill active:scale-[.97]",
        on ? "bg-brand-soft text-brand-text hover:bg-brand-soft" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
      {!!count && <span className="text-[11.5px] font-medium tabular max-sm:hidden">{fmtNum(count)}</span>}
    </button>
  );
}

export interface Counts {
  all: number;
  confirmed: number;
  pending: number;
  unsubscribed: number;
  stale: number;
  mailFailed: number;
}

/** Status counts from the lists data: the scoped/filtered list, or every list summed. */
export function countsFor(lists: MailList[], listKey?: string): Counts {
  const src = listKey ? lists.filter((l) => l.list_key === listKey) : lists;
  const c = { confirmed: 0, pending: 0, unsubscribed: 0, stale: 0, mailFailed: 0 };
  for (const l of src) {
    c.confirmed += l.confirmed;
    c.pending += l.pending;
    c.unsubscribed += l.unsubscribed;
    c.stale += l.stale_pending;
    c.mailFailed += l.mail_failed ?? 0;
  }
  return { ...c, all: c.confirmed + c.pending + c.unsubscribed };
}

/** Sticks to the top of the table's scroller; rows pass under it. */
export const ContactsToolbar = forwardRef<
  HTMLDivElement,
  {
    status: StatusFilter;
    onStatus: (s: StatusFilter) => void;
    q: string;
    onQ: (v: string) => void;
    stale: boolean;
    onStale: (on: boolean) => void;
    mailFailed: boolean;
    onMailFailed: (on: boolean) => void;
    counts: Counts | null;
    lists: MailList[];
    listKey?: string;
    onList: (k: string) => void;
    showListFilter: boolean;
    /** rows matching the filters, for the count beside the email filter */
    total: number | null;
  }
>(function ContactsToolbar({ status, onStatus, q, onQ, stale, onStale, mailFailed, onMailFailed, counts, lists, listKey, onList, showListFilter, total }, ref) {
  const [draft, setDraft] = useDebouncedField(q, onQ);
  const phone = useMediaQuery("(max-width: 39.9375rem)");
  const n = (v: number | undefined) => (v === undefined ? undefined : fmtNum(v));

  return (
    <div ref={ref} className="ct-bar">
      <div className="max-w-full overflow-x-auto [scrollbar-width:none] max-sm:w-full">
        <Segmented<StatusFilter>
          collapseCounts
          stretch={phone}
          ariaLabel="Status"
          value={status}
          onChange={onStatus}
          options={[
            { value: "all", label: "All", count: n(counts?.all) },
            { value: "confirmed", label: "Confirmed", count: n(counts?.confirmed) },
            { value: "pending", label: "Pending", count: n(counts?.pending) },
            { value: "unsubscribed", label: "Unsubscribed", count: n(counts?.unsubscribed) },
          ]}
        />
      </div>
      <FilterInput
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="Filter by email"
        aria-label="Filter contacts by email"
        autoComplete="off"
        spellCheck={false}
        className={cn("sm:max-w-[230px] sm:grow sm:min-w-[150px] sm:basis-[150px]", showListFilter ? "max-sm:w-full" : "max-sm:w-auto max-sm:min-w-28 max-sm:flex-1")}
        title="Status counts don't change with the email filter"
      />
      <span role="status" className="text-xs whitespace-nowrap text-faint tabular empty:hidden">
        {q.trim() && total !== null ? `${fmtNum(total)} ${total === 1 ? "match" : "matches"}` : ""}
      </span>
      {showListFilter && (
        <select aria-label="List" value={listKey ?? ""} onChange={(e) => onList(e.target.value)} className={cn(selectClass, "max-w-36 max-sm:min-w-28 max-sm:flex-1")}>
          <option value="">All lists</option>
          {lists.map((l) => (
            <option key={l.list_key} value={l.list_key}>
              {l.name}
            </option>
          ))}
        </select>
      )}
      <Toggle on={stale} onToggle={onStale} count={counts?.stale} title="Pending for more than 48 hours">
        <StatusGlyph status="pending" />
        Waiting over 2 days
      </Toggle>
      {(mailFailed || !!counts?.mailFailed) && (
        <Toggle on={mailFailed} onToggle={onMailFailed} count={counts?.mailFailed} title="The confirmation email didn't go out">
          <TriangleAlert aria-hidden className="size-3.5 text-danger" />
          Email failed
        </Toggle>
      )}
    </div>
  );
});

/** "1–50 of 472" and previous/next, at the end of the list. */
export function ContactsPager({ page, total, onPage, fetching }: { page: number; total: number; onPage: (n: number) => void; fetching: boolean }) {
  const from = Math.min(total, (page - 1) * PAGE_SIZE + 1);
  const to = Math.min(total, page * PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <nav aria-label="Pages" className="flex items-center justify-end gap-2.5 px-(--page-x) pt-3">
      <span className={cn("text-xs text-faint tabular", fetching && "opacity-60")} aria-live="polite">
        {`${fmtNum(from)}–${fmtNum(to)} of ${fmtNum(total)}`}
      </span>
      <span className="flex gap-1.5">
        <IconBtn label="Previous page" className="bg-fill" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft />
        </IconBtn>
        <IconBtn label="Next page" className="bg-fill" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          <ChevronRight />
        </IconBtn>
      </span>
    </nav>
  );
}
