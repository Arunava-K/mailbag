import { useMemo } from "react";
import { Layers, SearchX, ServerCrash } from "lucide-react";
import { Btn } from "@/components/Btn";
import { EmptyState } from "@/components/EmptyState";
import { FilterInput } from "@/components/FilterInput";
import { Segmented } from "@/components/Segmented";
import { Sparkline } from "@/components/Sparkline";
import { StatusGlyph } from "@/components/StatusGlyph";
import { NewListButton } from "@/components/shell/NewListButton";
import { Page } from "@/components/shell/Page";
import { Table, TableScroll, Td, Th, Tr } from "@/components/table/Table";
import { Skeleton } from "@/components/ui/skeleton";
import type { ListType } from "@/lib/api";
import { fmtNum, parseTs, shortDate, typeLabel } from "@/lib/format";
import { useLists, useStats } from "@/lib/queries";
import { Link, navigate, useSearchParams } from "@/lib/router";
import { paths } from "@/lib/routes";
import { cn } from "@/lib/utils";

type TypeFilter = "all" | ListType;

/** /lists: every list with counts and a 30-day sparkline. Filters live in the URL (`type`, `q`). */
export function ListsPage() {
  const [params, setParams] = useSearchParams();
  const lists = useLists();
  const stats = useStats(30);
  const type: TypeFilter = params.get("type") === "newsletter" || params.get("type") === "waitlist" ? (params.get("type") as ListType) : "all";
  const q = params.get("q") ?? "";

  const all = lists.data ?? [];
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter(
      (l) => (type === "all" || l.type === type) && (!needle || l.name.toLowerCase().includes(needle) || l.list_key.toLowerCase().includes(needle)),
    );
  }, [all, type, q]);
  const count = (t: ListType) => all.filter((l) => l.type === t).length;

  const crumbs = [{ label: "Lists" }];

  if (lists.isError && !lists.data) {
    return (
      <Page crumbs={crumbs}>
          <EmptyState
            tone="error"
            icon={ServerCrash}
            title="Couldn't load lists"
            description={lists.error instanceof Error ? lists.error.message : undefined}
            action={<Btn onClick={() => void lists.refetch()}>Retry</Btn>}
          />
      </Page>
    );
  }
  if (lists.isSuccess && all.length === 0) {
    return (
      <Page crumbs={crumbs}>
          <EmptyState
            icon={Layers}
            title="No lists yet"
            description="A list is one signup form. Create a newsletter or a waitlist, paste its embed snippet on your site, and confirmed signups show up here."
            action={<NewListButton />}
          />
      </Page>
    );
  }

  return (
    <Page crumbs={crumbs} actions={<NewListButton />}>
      <div className="flex flex-wrap items-center gap-2.5">
        <Segmented<TypeFilter>
          ariaLabel="List type"
          value={type}
          onChange={(v) => setParams({ type: v === "all" ? null : v }, { replace: false })}
          options={[
            { value: "all", label: "All", count: lists.data ? all.length : undefined },
            { value: "newsletter", label: "Newsletters", count: lists.data ? count("newsletter") : undefined },
            { value: "waitlist", label: "Waitlists", count: lists.data ? count("waitlist") : undefined },
          ]}
        />
        <FilterInput
          value={q}
          onChange={(e) => setParams({ q: e.target.value })}
          placeholder="Filter by name or key…"
          aria-label="Filter lists by name or key"
        />
      </div>
      {lists.isPending ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <EmptyState
          compact
          icon={SearchX}
          title="No lists match"
          description="Try a different type or search."
          action={<Btn size="sm" onClick={() => setParams({ type: null, q: null }, { replace: false })}>Clear filters</Btn>}
        />
      ) : (
        // pulled out by the cell padding, so the text lines up with the page title
        <TableScroll className="-mx-2.5 w-[calc(100%+20px)] max-w-none">
          <Table>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th className="max-md:hidden">Type</Th>
                <Th right>Confirmed</Th>
                <Th right>Pending</Th>
                <Th right className="max-sm:hidden">
                  Unsubscribed
                </Th>
                <Th className="pl-6 max-sm:hidden">Created</Th>
                <Th className="w-[112px] max-sm:hidden">30d signups</Th>
              </tr>
            </thead>
            <tbody>
              {shown.map((l) => {
                const s = stats.data?.list_series?.[l.list_key];
                return (
                  <Tr key={l.list_key} className="cursor-pointer" onClick={() => navigate(paths.list(l.list_key))}>
                    <Td className="h-[46px] w-full max-w-0">
                      <Link
                        to={paths.list(l.list_key)}
                        onClick={(e) => e.stopPropagation()}
                        className="block truncate rounded-sm font-[550]"
                      >
                        {l.name}
                      </Link>
                      <span className="block text-xs text-muted-foreground md:hidden">{typeLabel[l.type]}</span>
                    </Td>
                    <Td className="text-muted-foreground max-md:hidden">{typeLabel[l.type]}</Td>
                    <Td num className="font-[570]">
                      {fmtNum(l.confirmed)}
                    </Td>
                    <Td num className={cn(l.stale_pending > 0 ? "font-[570] text-brand-text" : "text-muted-foreground")}>
                      <span className="inline-flex items-center gap-1.5">
                        {l.stale_pending > 0 && (
                          <span title={`${l.stale_pending} pending for more than 48 hours`} className="inline-flex">
                            <StatusGlyph status="pending" />
                            <span className="sr-only">{l.stale_pending} stale</span>
                          </span>
                        )}
                        {fmtNum(l.pending)}
                      </span>
                    </Td>
                    <Td num className="text-muted-foreground max-sm:hidden">
                      {fmtNum(l.unsubscribed)}
                    </Td>
                    <Td className="pl-6 text-muted-foreground max-sm:hidden">{shortCreated(l.created_at)}</Td>
                    <Td className="max-sm:hidden">
                      {s ? (
                        <Sparkline
                          width={88}
                          values={s}
                          label={`${l.name}: ${fmtNum(s.reduce((a, b) => a + b, 0))} confirmed signups in the last 30 days`}
                        />
                      ) : stats.isPending ? (
                        <Skeleton className="h-4 w-[88px]" />
                      ) : (
                        <span className="text-faint">—</span>
                      )}
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        </TableScroll>
      )}
    </Page>
  );
}

function shortCreated(iso: string): string {
  const d = parseTs(iso);
  return d ? shortDate(d) : "—";
}
