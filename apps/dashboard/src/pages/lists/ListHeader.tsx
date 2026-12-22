import { Copy } from "lucide-react";
import type { MailList } from "@/lib/api";
import { useCopy } from "@/lib/clipboard";
import { fmtNum, parseTs, shortDate, typeLabel } from "@/lib/format";
import { Link } from "@/lib/router";
import { LIST_TABS, paths, type ListTab } from "@/lib/routes";
import { cn } from "@/lib/utils";

export const tabLabel: Record<ListTab, string> = {
  contacts: "Contacts",
  activity: "Activity",
  embed: "Form & embed",
  email: "Welcome email",
  settings: "Settings",
};

/** The list key as a click-to-copy chip (truncated; the full key is copied). */
export function KeyChip({ listKey }: { listKey: string }) {
  const copy = useCopy();
  const short = listKey.length > 14 ? `${listKey.slice(0, 11)}…` : listKey;
  return (
    <button
      type="button"
      onClick={() => void copy(listKey, "List key")}
      aria-label={`Copy list key ${listKey}`}
      title={`${listKey} (click to copy)`}
      className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-fill px-2.5 font-mono text-[11.5px] text-muted-foreground transition-transform duration-[140ms] ease-out hover:text-foreground active:scale-[.97] max-sm:hidden"
    >
      {short}
      <Copy className="size-[13px]" aria-hidden />
    </button>
  );
}

/** Meta line and tab links shown above every list tab. The name is the page title. */
export function ListHeader({ list, tab }: { list: MailList; tab: ListTab }) {
  const created = parseTs(list.created_at);
  const total = list.confirmed + list.pending + list.unsubscribed;
  return (
    <div className="shrink-0 border-b border-line px-(--page-x)">
      <p className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-muted-foreground tabular">
        <span className="text-foreground">
          {typeLabel[list.type]}, sent with {list.provider === "plunk" ? "Plunk" : "SMTP"}
        </span>
        <span>
          <b className="font-[570] text-foreground">{fmtNum(list.confirmed)}</b> confirmed
        </span>
        <span>
          <b className={cn("font-[570]", list.pending > 0 ? "text-brand-text" : "text-foreground")}>{fmtNum(list.pending)}</b> pending
        </span>
        <span>
          <b className="font-[570] text-foreground">{fmtNum(list.unsubscribed)}</b> unsubscribed
        </span>
        {list.sender_email && <span className="min-w-0 break-all">from {list.sender_email}</span>}
        {created && <span>created {shortDate(created)}</span>}
      </p>
      <nav aria-label="List sections" className="-mx-1 -mb-px mt-3 flex gap-3.5 overflow-x-auto px-1 [scrollbar-width:none]">
        {LIST_TABS.map((t) => (
          <Link
            key={t}
            to={paths.list(list.list_key, t)}
            aria-current={t === tab ? "page" : undefined}
            className={cn(
              "relative pb-3 font-[550] whitespace-nowrap text-muted-foreground hover:text-foreground focus-visible:-outline-offset-2",
              // its own flat bar on the rule: a border would bend with any corner radius
              t === tab && "text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-ink",
            )}
          >
            {tabLabel[t]}
            {t === "contacts" && <span className="ml-1.5 text-[11.5px] font-medium text-faint tabular">{fmtNum(total)}</span>}
          </Link>
        ))}
      </nav>
    </div>
  );
}
