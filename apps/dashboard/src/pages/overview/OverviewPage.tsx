import { useState } from "react";
import { Mail, ServerCrash } from "lucide-react";
import { Btn } from "@/components/Btn";
import { EmptyState } from "@/components/EmptyState";
import { CloseIcon } from "@/components/icons";
import { Panel } from "@/components/Panel";
import { Segmented } from "@/components/Segmented";
import { NewListButton } from "@/components/shell/NewListButton";
import { Page } from "@/components/shell/Page";
import { Skeleton } from "@/components/ui/skeleton";
import { STATS_RANGES, type MailList, type Stats, type StatsRange } from "@/lib/api";
import { fmtNum } from "@/lib/format";
import { useLists, useStats } from "@/lib/queries";
import { useSearchParams } from "@/lib/router";
import { Attention } from "./Attention";
import { headline, spanLabel } from "./headline";
import { Latest } from "./Latest";
import { ListsSummary } from "./ListsSummary";
import { SignupsChart, type DayRange } from "./SignupsChart";

function parseRange(v: string | null): StatsRange {
  const n = Number(v);
  return (STATS_RANGES as readonly number[]).includes(n) ? (n as StatsRange) : 30;
}

/** Hovered and selected days, held as calendar days so a refetch or midnight can't move them. */
interface Picked {
  range: StatsRange;
  hover: string | null;
  selection: [string, string] | null;
}

/** Headline, chart, attention strip, lists and latest events, all for the same days. */
function Dashboard({ lists, stats, range }: { lists: MailList[]; stats: Stats; range: StatsRange }) {
  const [picked, setPicked] = useState<Picked>({ range, hover: null, selection: null });
  // a new range starts clean
  if (picked.range !== range) setPicked({ range, hover: null, selection: null });

  const { series } = stats;
  const last = series.length - 1;
  const first = Math.max(0, series.length - range);
  const indexOf = (day: string | null) => {
    const i = day === null ? -1 : series.findIndex((d) => d.day === day);
    return i < first ? null : i;
  };
  const hover = indexOf(picked.hover);
  const a = indexOf(picked.selection?.[0] ?? null);
  const b = indexOf(picked.selection?.[1] ?? null);
  const selection: DayRange | null = a !== null && b !== null ? [a, b] : null;
  const days = selection ?? (hover !== null ? [hover, hover] : null);
  const from = days ? Math.min(...days) : first;
  const to = days ? Math.max(...days) : last;

  const everyone = lists.reduce((s, l) => s + l.confirmed + l.pending + l.unsubscribed, 0);
  const h = headline(stats, from, to, days !== null, everyone);
  const selFrom = selection ? Math.min(...selection) : first;
  const selTo = selection ? Math.max(...selection) : last;

  return (
    <>
      <div className="ov-headline">
        <div className="min-w-0">
          <div className="ov-label">
            <span>{h.label}</span>
            {selection && (
              <button
                type="button"
                className="ov-clear"
                aria-label="Clear selected days"
                onClick={(e) => {
                  setPicked((p) => ({ ...p, hover: null, selection: null }));
                  e.currentTarget.closest(".ov")?.querySelector<HTMLElement>("[role=slider]")?.focus({ preventScroll: true });
                }}
              >
                <CloseIcon />
              </button>
            )}
          </div>
          <b className="ov-big">{fmtNum(h.totals.confirmed)}</b>
          <p className="ov-compare">{h.comparison}</p>
        </div>
        <dl className="ov-stats">
          {[
            ["Confirm rate", h.rate],
            ["Pending", fmtNum(h.totals.pending)],
            ["Unsubscribed", fmtNum(h.totals.unsubscribed)],
          ].map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </div>

      <SignupsChart
        series={series}
        range={range}
        hover={hover}
        selection={selection}
        onHover={(i) => setPicked((p) => ({ ...p, hover: i === null ? null : series[i].day }))}
        onSelect={(s) => setPicked((p) => ({ ...p, selection: s && [series[s[0]].day, series[s[1]].day] }))}
        summary={`${h.label}: ${fmtNum(h.totals.confirmed)} confirmed, ${fmtNum(h.totals.pending)} pending`}
      />
      <div className="ov-legend">
        <span>
          <i />
          Confirmed
        </span>
        <span>
          <i data-pending />
          Still pending
        </span>
        <em>Drag across days to add them up</em>
      </div>

      <Attention lists={lists} />

      <div className="ov-cols">
        <ListsSummary
          lists={lists}
          series={stats.list_series}
          first={first}
          from={selFrom}
          to={selTo}
          period={selection ? spanLabel(stats, selFrom, selTo) : `Last ${range} days`}
        />
        <Latest />
      </div>
    </>
  );
}

/** For APIs that report no daily series: the parts that don't depend on it. */
function WithoutSeries({ lists, children }: { lists: MailList[]; children: React.ReactNode }) {
  return (
    <>
      <Panel>{children}</Panel>
      <Attention lists={lists} />
      <div className="ov-cols">
        <ListsSummary lists={lists} first={0} from={0} to={0} period="" />
        <Latest />
      </div>
    </>
  );
}

/** Mirrors the loaded layout's heights so nothing jumps. */
function Loading({ lists }: { lists?: MailList[] }) {
  return (
    <div aria-busy="true" aria-label="Loading overview">
      <div className="ov-headline">
        <div>
          <div className="ov-label">
            <Skeleton className="h-3.5 w-36" />
          </div>
          {/* each block is as tall as the line it stands in for */}
          <div className="ov-big flex h-[1em] items-center">
            <Skeleton className="h-[0.8em] w-28" />
          </div>
          <div className="flex h-[1.45em] items-center">
            <Skeleton className="h-3.5 w-48" />
          </div>
        </div>
        <Skeleton className="ov-stats h-9 w-64" />
      </div>
      <Skeleton className="ov-chart-space" />
      <div className="ov-legend">
        <span>&nbsp;</span>
      </div>
      {/* the lists usually arrive first; with them the strip and its warnings take their real height */}
      {lists ? <Attention lists={lists} /> : <Skeleton className="mt-[22px] h-16 rounded-xl" />}
      <div className="ov-cols">
        <Skeleton className="h-48" />
        <Skeleton className="h-48" />
      </div>
    </div>
  );
}

export function OverviewPage() {
  const [params, setParams] = useSearchParams();
  const range = parseRange(params.get("range"));

  const lists = useLists();
  // one window of 90 days answers every range, so switching never refetches
  const stats = useStats(90);

  const actions = (
    <>
      <Segmented<`${StatsRange}`>
        ariaLabel="Date range"
        value={`${range}`}
        onChange={(v) => setParams({ range: v === "30" ? null : v })}
        options={STATS_RANGES.map((r) => ({ value: `${r}` as const, label: `${r}d` }))}
      />
      <NewListButton />
    </>
  );
  const crumbs = [{ label: "Overview" }];
  const retry = () => {
    void lists.refetch();
    void stats.refetch();
  };

  // Both core queries failed and nothing is cached: the API is unreachable or the key was revoked.
  if (lists.isError && stats.isError && !lists.data && !stats.data) {
    const msg = lists.error instanceof Error ? lists.error.message : "request failed";
    return (
      <Page crumbs={crumbs} actions={actions}>
        <Panel>
          <EmptyState
            tone="error"
            icon={ServerCrash}
            title="Can't load data from the API"
            description={`${msg}. Check that the API is running and reachable, then retry.`}
            action={<Btn onClick={retry}>Retry</Btn>}
          />
        </Panel>
      </Page>
    );
  }

  if (lists.isSuccess && lists.data.length === 0) {
    return (
      <Page crumbs={crumbs} actions={actions}>
        <Panel>
          <EmptyState
            icon={Mail}
            title="Create your first list"
            description="A list collects signups from your site's form with double opt-in. Make one, then paste its embed snippet on your page."
            action={<NewListButton />}
          />
        </Panel>
      </Page>
    );
  }

  const body = () => {
    if (lists.isPending || stats.isPending) return <Loading lists={lists.data} />;
    if (!lists.data)
      return (
        <Panel>
          <EmptyState tone="error" title="Couldn't load your lists" action={<Btn onClick={retry}>Retry</Btn>} />
        </Panel>
      );
    if (!stats.data)
      return (
        <WithoutSeries lists={lists.data}>
          <EmptyState
            compact
            title="Couldn't load signups"
            description="Check the API connection."
            action={
              <Btn size="sm" onClick={() => void stats.refetch()}>
                Retry
              </Btn>
            }
          />
        </WithoutSeries>
      );
    if (!stats.data.series?.length)
      return (
        <WithoutSeries lists={lists.data}>
          <EmptyState compact title="No daily breakdown from this API version" description="Update the API to see the signups chart." />
        </WithoutSeries>
      );
    return <Dashboard lists={lists.data} stats={stats.data} range={range} />;
  };

  return (
    <Page crumbs={crumbs} actions={actions}>
      <div className="ov">{body()}</div>
    </Page>
  );
}
