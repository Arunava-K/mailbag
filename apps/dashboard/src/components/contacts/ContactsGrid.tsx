import type { MouseEvent } from "react";
import { TriangleAlert } from "lucide-react";
import type { Contact } from "@/lib/api";
import { sourceOf } from "@/lib/contactMeta";
import { contactId, type ContactRef } from "@/lib/contactRef";
import { agoShort, fullTime, parseTs } from "@/lib/format";
import { cn } from "@/lib/utils";
import { StatusLabel, statusText } from "../StatusLabel";
import { RowCheckbox } from "../table/RowCheckbox";
import type { useRowSelection } from "../table/useRowSelection";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** Which day heading a signup sits under, by the viewer's own calendar. */
function dayGroup(iso: string, now: Date): string {
  const d = parseTs(iso);
  if (!d) return "Unknown date";
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  // rounded: a day with a clock change is 23 or 25 hours long
  const days = Math.round((midnight(now) - midnight(d)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return WEEKDAYS[d.getDay()];
  if (days < 14) return "Last week";
  return d.getFullYear() === now.getFullYear() ? MONTHS[d.getMonth()] : `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

const age = (iso: string) => {
  const a = agoShort(iso);
  return a === "now" ? "1m" : a;
};

function Status({ c }: { c: Contact }) {
  if (c.status === "confirmed") {
    return (
      <StatusLabel status="confirmed">
        <span className="sr-only">{statusText.confirmed}</span>
      </StatusLabel>
    );
  }
  if (c.status === "pending" && c.mail_state === "failed") {
    return (
      <span className="inline-flex items-center gap-1.5 align-middle text-xs font-[530] text-danger">
        <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
        Email failed
      </span>
    );
  }
  if (c.status === "pending") {
    return (
      <StatusLabel status="pending">
        Pending<span className="ct-since">&nbsp;{age(c.created_at)}</span>
      </StatusLabel>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 align-middle text-xs">
      <span aria-hidden className="size-3.5" />
      {statusText.unsubscribed}
    </span>
  );
}

/**
 * The contacts table: rows grouped under sticky day headings (consecutive rows of this page).
 * It keeps table semantics but is laid out as a grid (index.css), hence the explicit roles.
 */
export function ContactsGrid({
  rows,
  showList,
  sel,
  activeRow,
  open,
  leaving,
  onRow,
  dim,
  now,
}: {
  rows: Contact[];
  showList: boolean;
  sel: ReturnType<typeof useRowSelection<Contact>>;
  activeRow: number | null;
  open: ContactRef | null;
  /** ids of rows just deleted, on their way out */
  leaving: ReadonlySet<string>;
  onRow: (index: number, e: MouseEvent) => void;
  dim: boolean;
  now: Date;
}) {
  // keyed by heading, not position, so deleting a row doesn't remount (and unfocus) the ones below
  const groups: { key: string; label: string; from: number; rows: Contact[] }[] = [];
  const times = new Map<string, number>();
  rows.forEach((c, i) => {
    const label = dayGroup(c.created_at, now);
    if (groups[groups.length - 1]?.label === label) return void groups[groups.length - 1].rows.push(c);
    const n = (times.get(label) ?? 0) + 1;
    times.set(label, n);
    groups.push({ key: `${label} ${n}`, label, from: i, rows: [c] });
  });
  const cols = showList ? 6 : 5;

  return (
    <table role="table" aria-label="Contacts" className={cn("ct", showList && "ct-lists", sel.count > 0 && "ct-some", dim && "opacity-60")}>
      <thead role="rowgroup" className="sr-only">
        <tr role="row">
          <th role="columnheader" scope="col">
            Select
          </th>
          <th role="columnheader" scope="col">
            Email
          </th>
          <th role="columnheader" scope="col">
            Status
          </th>
          {showList && (
            <th role="columnheader" scope="col">
              List
            </th>
          )}
          <th role="columnheader" scope="col">
            Source
          </th>
          <th role="columnheader" scope="col">
            Signed up
          </th>
        </tr>
      </thead>
      {groups.map((g) => (
        <tbody role="rowgroup" key={g.key}>
          <tr role="row" className="ct-day">
            <th role="rowheader" scope="rowgroup" colSpan={cols}>
              {g.label}
            </th>
          </tr>
          {g.rows.map((c, j) => {
            const i = g.from + j;
            const id = contactId({ listKey: c.list_key, email: c.email });
            const isOpen = open?.listKey === c.list_key && open.email === c.email.toLowerCase();
            const src = sourceOf(c.metadata);
            return (
              <tr
                key={id}
                role="row"
                data-row-index={i}
                data-contact={id}
                data-status={c.status}
                data-selected={sel.isSelected(id) || undefined}
                data-open={isOpen || undefined}
                data-active={activeRow === i || undefined}
                data-leaving={leaving.has(id) || undefined}
                onClick={(e) => onRow(i, e)}
                className="ct-row"
              >
                <td role="cell" className="ct-check" onClick={(e) => e.stopPropagation()}>
                  <RowCheckbox checked={sel.isSelected(id)} onToggle={(shift) => sel.toggle(id, shift)} label={`Select ${c.email}`} />
                </td>
                <td role="cell" className="ct-email">
                  <button
                    type="button"
                    data-row-open
                    aria-label={`Open ${c.email}`}
                    title={c.email}
                    // focus lands here after a held Enter deletes a neighbour: don't let the repeat open it
                    onKeyDown={(e) => e.repeat && e.preventDefault()}
                  >
                    {c.email}
                  </button>
                </td>
                <td
                  role="cell"
                  className="ct-status tabular"
                  title={
                    c.status === "confirmed" && c.confirmed_at
                      ? `Confirmed ${fullTime(c.confirmed_at)}`
                      : c.status === "pending" && c.mail_state === "failed"
                        ? (c.mail_error ?? undefined)
                        : undefined
                  }
                >
                  <Status c={c} />
                </td>
                {showList && (
                  <td role="cell" className="ct-list" title={c.list_name}>
                    {c.list_name}
                  </td>
                )}
                <td role="cell" className="ct-source" title={src ?? undefined}>
                  {src}
                </td>
                <td role="cell" className="ct-age tabular" title={fullTime(c.created_at)}>
                  {age(c.created_at)}
                </td>
              </tr>
            );
          })}
        </tbody>
      ))}
    </table>
  );
}
