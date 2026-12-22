import { Btn } from "@/components/Btn";
import { StatusGlyph } from "@/components/StatusGlyph";
import { Skeleton } from "@/components/ui/skeleton";
import type { ActivityType, ContactStatus } from "@/lib/api";
import { agoShort, fullTime } from "@/lib/format";
import { useActivity } from "@/lib/queries";
import { Link } from "@/lib/router";
import { paths } from "@/lib/routes";

const glyph: Record<ActivityType, ContactStatus> = { signup: "pending", confirmed: "confirmed", unsubscribed: "unsubscribed" };
const verb: Record<ActivityType, string> = { signup: "signed up", confirmed: "confirmed", unsubscribed: "unsubscribed" };

/** The six newest events, one line each. Each opens that contact. */
export function Latest() {
  const activity = useActivity({ limit: 6 });
  const events = activity.data?.events;

  return (
    <section className="min-w-0" aria-labelledby="ov-latest">
      <div className="ov-latest-head">
        <h2 id="ov-latest" className="ov-h2">
          Latest
        </h2>
        <Link to={paths.activity()} className="ov-more">
          View all
        </Link>
      </div>
      {!events ? (
        activity.isError ? (
          <div className="flex items-center gap-2 py-2 text-muted-foreground" role="alert">
            Couldn't load activity.
            <Btn size="sm" onClick={() => void activity.refetch()}>
              Retry
            </Btn>
          </div>
        ) : (
          <div aria-hidden>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="ov-event">
                <Skeleton className="col-span-3 h-4" />
              </div>
            ))}
          </div>
        )
      ) : events.length === 0 ? (
        <p className="py-2 text-muted-foreground">Signups, confirmations and unsubscribes will show up here.</p>
      ) : (
        <ul>
          {events.map((e) => (
            <li key={`${e.type}-${e.list_key}-${e.email}-${e.at}`} className="ov-row">
              <Link to={paths.contact(e.list_key, e.email)} className="ov-event">
                <StatusGlyph status={glyph[e.type]} />
                {/* a narrow column shortens the address, never the verb */}
                <span className="flex min-w-0 gap-1 whitespace-nowrap">
                  <b className="truncate">{e.email}</b> {verb[e.type]}
                </span>
                <time dateTime={e.at} title={fullTime(e.at)}>
                  {agoShort(e.at)}
                </time>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
