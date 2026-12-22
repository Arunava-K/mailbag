import type { ActivityEvent, ActivityType, ContactStatus } from "@/lib/api";
import { agoShort, fmtClock, fullTime } from "@/lib/format";
import { Link } from "@/lib/router";
import { paths } from "@/lib/routes";
import { StatusGlyph } from "./StatusGlyph";

const glyph: Record<ActivityType, ContactStatus> = { signup: "pending", confirmed: "confirmed", unsubscribed: "unsubscribed" };
const verb: Record<ActivityType, string> = { signup: "signed up", confirmed: "confirmed", unsubscribed: "unsubscribed" };
const preposition: Record<ActivityType, string> = { signup: "for", confirmed: "on", unsubscribed: "from" };

/**
 * Event list: status glyph, "email signed up for List", time. Each row opens that contact.
 * Used on Overview (limit 8) and, grouped by day, on the Activity pages (see ActivityGroups).
 */
export function ActivityFeed({
  events,
  now = Date.now(),
  showList = true,
  clock,
}: {
  events: ActivityEvent[];
  now?: number;
  /** name the list (turn off inside a single list) */
  showList?: boolean;
  /** show the time of day ("14:32") instead of the age; use under day headings */
  clock?: boolean;
}) {
  return (
    <ul className="-mx-2.5">
      {events.map((e) => (
        <li
          key={`${e.type}-${e.list_key}-${e.email}-${e.at}`}
          className="group/ev relative before:absolute before:inset-x-2.5 before:top-0 before:h-px before:bg-line first:before:hidden hover:before:hidden [li:hover+&]:before:hidden"
        >
          <Link
            to={paths.contact(e.list_key, e.email)}
            className="grid min-h-[38px] grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-2 rounded-[9px] px-2.5 hover:bg-fill max-sm:min-h-11"
          >
            <StatusGlyph status={glyph[e.type]} />
            {/* phones have no room for one sentence, so the address gets its own line */}
            <span className="truncate text-muted-foreground max-sm:py-1.5">
              <b className="font-[530] text-foreground max-sm:block max-sm:truncate">{e.email}</b>{" "}
              <span className="max-sm:block max-sm:truncate max-sm:text-xs">
                {verb[e.type]}
                {showList && ` ${preposition[e.type]} ${e.list_name}`}
              </span>
            </span>
            <time
              dateTime={e.at}
              title={fullTime(e.at)}
              className="text-xs text-faint tabular group-hover/ev:text-muted-foreground"
            >
              {clock ? fmtClock(e.at) : agoShort(e.at, now)}
            </time>
          </Link>
        </li>
      ))}
    </ul>
  );
}
