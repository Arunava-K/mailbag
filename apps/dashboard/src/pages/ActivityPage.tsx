import { ActivityGroups, TypeChips, useActivityTypes } from "@/components/ActivityGroups";
import { selectClass } from "@/components/Field";
import { Page } from "@/components/shell/Page";
import { useLists } from "@/lib/queries";
import { useSearchParams } from "@/lib/router";
import { cn } from "@/lib/utils";

/** /activity: everything that happened across lists, newest first. The first page refreshes every 30s. */
export function ActivityPage() {
  const [params, setParams] = useSearchParams();
  const lists = useLists();
  const listKey = params.get("list") || undefined;
  const [types, setTypes] = useActivityTypes();

  return (
    <Page crumbs={[{ label: "Activity" }]}>
      <div className="flex w-full flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <TypeChips value={types} onChange={setTypes} />
          <span className="flex-1" />
          <select
            aria-label="List"
            value={listKey ?? ""}
            onChange={(e) => setParams({ list: e.target.value || null }, { replace: false })}
            className={cn(selectClass, "max-w-52")}
          >
            <option value="">All lists</option>
            {(lists.data ?? []).map((l) => (
              <option key={l.list_key} value={l.list_key}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        <ActivityGroups key={listKey ?? "all"} listKey={listKey} types={types} showList={!listKey} />
      </div>
    </Page>
  );
}
