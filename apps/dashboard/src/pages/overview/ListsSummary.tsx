import { LinkBtn } from "@/components/Btn";
import type { MailList } from "@/lib/api";
import { fmtNum, typeLabel } from "@/lib/format";
import { Link } from "@/lib/router";
import { paths } from "@/lib/routes";

const SHOWN = 8;
const sum = (days: number[], from: number, to: number) => days.slice(from, to + 1).reduce((a, b) => a + b, 0);

/**
 * The busiest lists. "New" counts the selected days; the order follows the range
 * (`first` onwards) so rows hold still while days are being selected.
 */
export function ListsSummary({
  lists,
  series,
  first,
  from,
  to,
  period,
}: {
  lists: MailList[];
  /** stats.list_series; missing on older APIs */
  series?: Record<string, number[]>;
  first: number;
  from: number;
  to: number;
  period: string;
}) {
  const inRange = (l: MailList) => sum(series?.[l.list_key] ?? [], first, Infinity);
  const rows = [...lists].sort((a, b) => inRange(b) - inRange(a) || b.confirmed - a.confirmed).slice(0, SHOWN);

  return (
    <section className="min-w-0" aria-labelledby="ov-lists">
      <div className="ov-list-head">
        <h2 id="ov-lists" className="ov-h2">
          Lists<small>{period}</small>
        </h2>
        <span aria-hidden>New</span>
        <span aria-hidden>Pending</span>
        <span aria-hidden>Total</span>
      </div>
      <ul>
        {rows.map((l) => {
          const s = series?.[l.list_key];
          return (
            <li key={l.list_key} className="ov-row">
              <Link to={paths.list(l.list_key)} className="ov-list">
                <span className="min-w-0">
                  <b>{l.name}</b>
                  <small>{typeLabel[l.type]}</small>
                </span>
                <span className="ov-n">
                  <span className="sr-only">New: </span>
                  {s ? fmtNum(sum(s, from, to)) : "–"}
                </span>
                <span className="ov-n">
                  <span className="sr-only">Pending: </span>
                  {fmtNum(l.pending)}
                </span>
                <span className="ov-n ov-total">
                  <span className="sr-only">Total: </span>
                  {fmtNum(l.confirmed)}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {lists.length > SHOWN && (
        <LinkBtn to={paths.lists()} variant="ghost" size="sm" className="mt-1.5 -ml-2.5">
          View all {fmtNum(lists.length)} lists
        </LinkBtn>
      )}
    </section>
  );
}
