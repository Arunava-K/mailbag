import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { Inbox, SearchX, ServerCrash } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import type { BulkAction, Contact, ContactsQuery, MailList } from "@/lib/api";
import { contactId, type ContactRef } from "@/lib/contactRef";
import { useBulkContacts, useContacts, useDeleteContact, useLists, useResendMany } from "@/lib/queries";
import { paths } from "@/lib/routes";
import { useToast } from "@/lib/toast";
import { Btn, LinkBtn } from "../Btn";
import { ConfirmDialog } from "../ConfirmDialog";
import { EmptyState } from "../EmptyState";
import { HoldButton } from "../HoldButton";
import { BulkBar } from "../table/BulkBar";
import { useRowNav } from "../table/useRowNav";
import { useRowSelection } from "../table/useRowSelection";
import { summarizeBulk } from "./bulkSummary";
import { ContactPanel } from "./ContactPanel";
import { ContactsGrid } from "./ContactsGrid";
import { ContactsPager, ContactsToolbar, countsFor } from "./ContactsToolbar";
import { focusSidePanel, type PanelIntent } from "./SidePanel";
import { PAGE_SIZE, useContactsView } from "./useContactsView";

const getId = (c: Contact) => contactId({ listKey: c.list_key, email: c.email });
const refOf = (c: Contact): ContactRef => ({ listKey: c.list_key, email: c.email.toLowerCase() });
const isRef = (c: Contact, ref: ContactRef) => c.list_key === ref.listKey && c.email.toLowerCase() === ref.email;
const rowButton = (id: string) => document.querySelector<HTMLElement>(`[data-contact="${CSS.escape(id)}"] [data-row-open]`);
/** matches the row's collapse in index.css */
const LEAVE_MS = 230;
const NONE: ReadonlySet<string> = new Set();

/** Ages and day headings move with the clock, not only when data does. */
function useNow(ms: number) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

/**
 * Deleting refetches before the call returns, which would drop the rows at once. So the rows on
 * screen are held until the deleted ones have collapsed.
 */
function useLeavingRows(rows: Contact[], query: ContactsQuery) {
  const [held, setHeld] = useState<{ query: ContactsQuery; rows: Contact[] } | null>(null);
  const [leaving, setLeaving] = useState(NONE);
  const shown = held?.query === query ? held.rows : rows;

  const remove = async <T,>(call: () => Promise<T>, gone: (result: T) => string[]) => {
    setHeld({ query, rows: shown });
    let ids: string[] = [];
    try {
      const result = await call();
      ids = gone(result);
      return result;
    } finally {
      setLeaving(new Set(ids));
      window.setTimeout(
        () => {
          setHeld(null);
          setLeaving(NONE);
        },
        ids.length ? LEAVE_MS : 0,
      );
    }
  };
  return { rows: shown, leaving, remove };
}

/**
 * Contacts toolbar + table + bulk bar + contact panel. Used by /contacts (all lists, with a list
 * column and filter) and by List detail → Contacts (`scope` pins one list). Fills its parent: render
 * inside a `<Page bare>` (or any flex column with a bounded height). State lives in the URL (useContactsView).
 */
export function ContactsTable({ scope }: { scope?: MailList }) {
  const scopeKey = scope?.list_key;
  const view = useContactsView(scopeKey);
  const toast = useToast();
  const lists = useLists();
  const contacts = useContacts(view.query);
  const bulk = useBulkContacts();
  const del = useDeleteContact();
  const resendMany = useResendMany();
  const [resending, setResending] = useState(false);
  const now = useNow(60_000);
  const { rows, leaving, remove } = useLeavingRows(contacts.data?.contacts ?? [], view.query);
  const total = contacts.data?.total ?? null;
  const [askDelete, setAskDelete] = useState(false);
  const [askResubscribe, setAskResubscribe] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const intent = useRef<PanelIntent>({});

  const sel = useRowSelection(rows, getId);
  const { setContact, setPage } = view;
  const open = view.contact;
  const openId = open ? contactId(open) : null;
  const fromRows = open ? rows.find((c) => isRef(c, open)) : undefined;

  /** Opening pushes history; moving the cursor with the panel open replaces it. */
  const show = (c: Contact, how: PanelIntent, replace = false) => {
    intent.current = how;
    setContact(refOf(c), replace);
  };
  const close = useCallback(() => setContact(null, true), [setContact]);

  const openFromKeyboard = (c: Contact) => {
    if (open && isRef(c, open)) focusSidePanel();
    else show(c, { keyboard: true });
  };
  const nav = useRowNav({
    count: rows.length,
    onOpen: (i) => openFromKeyboard(rows[i]),
    onToggle: (i) => sel.toggle(getId(rows[i])),
    onCursor: (i) => {
      if (open) show(rows[i], {}, true);
    },
  });
  const { active, setActive } = nav;

  const onRow = (i: number, e: MouseEvent) => {
    const c = rows[i];
    if (e.shiftKey || e.metaKey || e.ctrlKey) return sel.toggle(getId(c), e.shiftKey);
    setActive(i);
    // a click with no pointer behind it is Enter or Space on the row's button, or assistive tech
    if (e.detail === 0) return openFromKeyboard(c);
    if (open && isRef(c, open)) {
      intent.current = { pointer: true };
      close();
    } else show(c, { pointer: true });
  };

  // The cursor belongs to a contact, not a position: it follows the open one, and stays put through refetches.
  const cursor = useRef<string | null>(null);
  const seen = useRef({ rows: "", open: openId });
  const order = rows.map(getId).join("\n");
  useLayoutEffect(() => {
    const prev = seen.current;
    seen.current = { rows: order, open: openId };
    const follow = openId !== prev.open && openId ? openId : order !== prev.rows ? (openId ?? cursor.current) : null;
    if (!follow) return;
    const i = rows.findIndex((c) => contactId(refOf(c)) === follow);
    if (i >= 0) {
      setActive(i);
      // arriving by link or history: bring the row into view
      if (openId) document.querySelector(`[data-row-index="${i}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (follow === openId) setActive(null); // the open contact isn't listed: highlight nobody else
  }, [order, openId, rows, setActive]);
  useEffect(() => {
    cursor.current = active !== null && rows[active] ? contactId(refOf(rows[active])) : null;
    // rows are left out on purpose: only a cursor move changes which contact it is on
  }, [active]);

  // A new page or filter starts at the top.
  const viewKey = `${view.page} ${view.status} ${view.stale} ${view.mailFailed} ${view.listKey} ${view.q}`;
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [viewKey]);

  // Day headings stick below the toolbar, however many lines it wraps to.
  useLayoutEffect(() => {
    const bar = toolbar.current;
    if (!bar) return;
    const measure = () => scroller.current?.style.setProperty("--toolbar-h", `${bar.offsetHeight}px`);
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    measure();
    return () => observer.disconnect();
  }, []);

  // Deleting the last row of the last page leaves an empty page: step back.
  const pageCount = total === null ? 1 : Math.max(1, Math.ceil(total / PAGE_SIZE));
  useEffect(() => {
    if (contacts.data && !contacts.isPlaceholderData && view.page > pageCount) setPage(pageCount);
  }, [contacts.data, contacts.isPlaceholderData, view.page, pageCount, setPage]);

  // the URL as it is when a request comes back, not as it was when it was sent
  const openNow = useRef(open);
  openNow.current = open;
  const closeIfOpen = (ids: string[]) => {
    if (!openNow.current || !ids.includes(contactId(openNow.current))) return;
    intent.current = { pointer: true };
    close();
  };

  const deleteOne = async (c: Contact) => {
    const id = contactId(refOf(c));
    try {
      await remove(
        () => del.mutateAsync({ listKey: c.list_key, email: c.email }),
        () => [getId(c)],
      );
      // keep a keyboard user in the list: the neighbouring row takes over
      const i = rows.findIndex((r) => getId(r) === getId(c));
      const next = rows[i + 1] ?? rows[i - 1];
      const inPanel = !!document.activeElement?.closest("[data-side-panel]") || document.activeElement === document.body;
      closeIfOpen([id]);
      if (next && inPanel) window.setTimeout(() => rowButton(getId(next))?.focus({ preventScroll: true }), 0);
      toast(`${c.email} deleted`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Something went wrong", "err");
      throw e;
    }
  };

  const runBulk = async (action: BulkAction) => {
    const picked = sel.selectedRows.map((c) => ({ list_key: c.list_key, email: c.email }));
    const ids = (cs: typeof picked) => cs.map((p) => contactId({ listKey: p.list_key, email: p.email }));
    const call = () => bulk.mutateAsync({ action, contacts: picked });
    try {
      const res =
        action === "delete"
          ? await remove(call, (r) => {
              const failed = new Set(ids(r.failed));
              return ids(picked).filter((id) => !failed.has(id));
            })
          : await call();
      const s = summarizeBulk(action, res);
      toast(s.msg, s.kind);
      if (action === "delete") closeIfOpen(picked.map((p) => contactId({ listKey: p.list_key, email: p.email.toLowerCase() })));
      sel.clear();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Bulk action failed", "err");
      throw e;
    }
  };

  const runResend = async () => {
    const picked = sel.selectedRows.map((c) => ({ list_key: c.list_key, email: c.email }));
    setResending(true);
    const res = await resendMany(picked);
    setResending(false);
    // nothing got through to the API: keep the selection, so it can be tried again
    if (!res.ok && res.failed.every((f) => f.code === "request_failed")) return toast(res.failed[0].error, "err");
    const s = summarizeBulk("resend", res);
    toast(s.msg, s.kind);
    sel.clear();
  };

  // closing the tab would drop the batches not yet asked for
  useEffect(() => {
    if (!resending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [resending]);

  const unsubscribedCount = sel.selectedRows.filter((c) => c.status === "unsubscribed").length;
  const requestBulkConfirm = () => {
    if (unsubscribedCount > 0) setAskResubscribe(true);
    else void runBulk("confirm").catch(() => {});
  };

  // Esc: clear the selection first; only then close the panel. A keyboard close doesn't slide.
  const onEscape = () => {
    if (sel.count > 0) return false;
    close();
    return true;
  };

  const counts = lists.data ? countsFor(lists.data, view.listKey) : null;
  const allLists = lists.data ?? [];
  const busy = bulk.isPending || del.isPending || resending;

  let body;
  if (contacts.isPending) {
    body = (
      <div className="px-(--page-x)" aria-busy aria-label="Loading contacts">
        <Skeleton className="mt-4 mb-2.5 h-3 w-14" />
        {Array.from({ length: 12 }, (_, i) => (
          <div key={i} className="ct-ghost">
            <Skeleton className="h-3.5" style={{ width: `${38 + ((i * 17) % 34)}%` }} />
          </div>
        ))}
      </div>
    );
  } else if (contacts.isError && !contacts.data) {
    body = (
      <EmptyState
        tone="error"
        icon={ServerCrash}
        title="Couldn't load contacts"
        description={contacts.error instanceof Error ? contacts.error.message : undefined}
        action={<Btn onClick={() => void contacts.refetch()}>Retry</Btn>}
      />
    );
  } else if (rows.length === 0) {
    const noLists = !scope && lists.isSuccess && allLists.length === 0;
    body = view.hasFilters ? (
      <EmptyState
        icon={SearchX}
        title="No contacts match"
        description="Nothing fits the current filters. The status counts above ignore the email filter, so they can be higher than what you see."
        action={<Btn onClick={view.clearFilters}>Clear filters</Btn>}
      />
    ) : (
      <EmptyState
        icon={Inbox}
        title="No contacts yet"
        description={
          scope
            ? "Signups from this list's form will appear here. Paste the embed snippet on your site, or send a test signup."
            : noLists
              ? "Create a list first, then add its signup form to your site."
              : "Signups from any list's form will appear here."
        }
        action={
          scope ? (
            <LinkBtn to={paths.list(scope.list_key, "embed")}>Form &amp; embed</LinkBtn>
          ) : (
            <LinkBtn to={paths.lists()}>{noLists ? "Create a list" : "View lists"}</LinkBtn>
          )
        }
      />
    );
  } else {
    body = (
      <>
        <ContactsGrid
          rows={rows}
          showList={!scope}
          sel={sel}
          activeRow={active}
          open={open}
          leaving={leaving}
          onRow={onRow}
          dim={contacts.isPlaceholderData}
          now={now}
        />
        {total !== null && <ContactsPager page={view.page} total={total} onPage={view.setPage} fetching={contacts.isFetching} />}
      </>
    );
  }

  return (
    <div className="contacts relative flex min-h-0 flex-1 flex-col" data-panel={open ? "" : undefined} data-scoped={scope ? "" : undefined}>
      <div ref={scroller} className="ct-scroll" style={{ "--toolbar-h": "52px" } as CSSProperties}>
        <ContactsToolbar
          ref={toolbar}
          status={view.status}
          onStatus={view.setStatus}
          q={view.q}
          onQ={view.setQ}
          stale={view.stale}
          onStale={view.setStale}
          mailFailed={view.mailFailed}
          onMailFailed={view.setMailFailed}
          counts={counts}
          lists={allLists}
          listKey={view.listKey}
          onList={view.setList}
          showListFilter={!scope}
          total={total}
        />
        {body}
      </div>
      <BulkBar count={sel.count} onClear={sel.clear}>
        <Btn aria-label="Select all on this page" aria-pressed={sel.allSelected} onClick={sel.toggleAll}>
          <span className="bulk-long">Select all on this page</span>
          <span className="bulk-short">All</span>
        </Btn>
        <Btn disabled={busy} onClick={() => void runResend()}>
          {resending ? "Sending…" : "Resend"}
        </Btn>
        <Btn disabled={busy} onClick={requestBulkConfirm}>
          Confirm
        </Btn>
        <HoldButton
          label="Hold to delete"
          disabled={busy || sel.count === 0}
          onHold={() => void runBulk("delete").catch(() => {})}
          onFallback={() => setAskDelete(true)}
        />
      </BulkBar>
      <ContactPanel
        target={open}
        fromRows={fromRows}
        listType={(key) => allLists.find((l) => l.list_key === key)?.type}
        deleting={del.isPending}
        intent={intent}
        onClose={close}
        onEscape={onEscape}
        onDelete={deleteOne}
        returnFocus={(ref) => {
          const c = rows.find((r) => isRef(r, ref));
          return c ? rowButton(getId(c)) : null;
        }}
      />
      <ConfirmDialog
        open={askResubscribe}
        onOpenChange={setAskResubscribe}
        title={`Confirm ${sel.count} ${sel.count === 1 ? "contact" : "contacts"}?`}
        description={`${unsubscribedCount === 1 ? "One selected contact has" : `${unsubscribedCount} selected contacts have`} unsubscribed. Confirming manually subscribes them again, and they will receive mail. Only continue if they asked you to.`}
        confirmLabel={`Confirm ${sel.count}`}
        onConfirm={() => runBulk("confirm")}
      />
      <ConfirmDialog
        open={askDelete}
        onOpenChange={setAskDelete}
        title={`Delete ${sel.count} ${sel.count === 1 ? "contact" : "contacts"}?`}
        description="They are removed from their lists for good. Anyone who signs up again starts as a new, unconfirmed contact."
        confirmLabel={`Delete ${sel.count}`}
        destructive
        onConfirm={() => runBulk("delete")}
      />
    </div>
  );
}
