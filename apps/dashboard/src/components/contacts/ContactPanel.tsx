import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import type { Contact, ListType } from "@/lib/api";
import { fullTime, hoursSince, parseTs, shortDate } from "@/lib/format";
import { parseMetadata, prettyMetadata } from "@/lib/contactMeta";
import { contactId, type ContactRef } from "@/lib/contactRef";
import { useConfirmContact, useContacts, useResendContact } from "@/lib/queries";
import { useToast } from "@/lib/toast";
import { Btn, IconBtn } from "../Btn";
import { ConfirmDialog } from "../ConfirmDialog";
import { KeyValueList, Timeline, TimelineEvent } from "../DrawerParts";
import { HoldButton } from "../HoldButton";
import { CheckIcon, CloseIcon } from "../icons";
import { focusSidePanel, SidePanel, type PanelIntent } from "./SidePanel";
import { STALE_HOURS } from "./useContactsView";

const SENT_MS = 2000;

/** "38 minutes", "19 hours", "3 days". Rounds down, like the ages in the table. */
function inWords(ms: number): string {
  const m = Math.max(1, Math.floor(ms / 60000));
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return m < 60 ? unit(m, "minute") : m < 1440 ? unit(Math.floor(m / 60), "hour") : unit(Math.floor(m / 1440), "day");
}

/** "Dec 21 at 10:40 PM", with the year when it isn't this one. */
function when(iso: string | null): string {
  const d = parseTs(iso);
  if (!d) return "";
  const year = d.getFullYear() === new Date().getFullYear() ? "" : `, ${d.getFullYear()}`;
  return `${shortDate(d)}${year} at ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}

function ContactTimeline({ c }: { c: Contact }) {
  const signedUp = parseTs(c.created_at);
  const confirmed = parseTs(c.confirmed_at);
  return (
    <>
      <Timeline>
        <TimelineEvent title="Signed up" detail={<span title={fullTime(c.created_at)}>{when(c.created_at)}</span>} />
        {c.status === "pending" ? (
          <TimelineEvent hollow title="Waiting to confirm" detail={signedUp && `${inWords(Date.now() - signedUp.getTime())} so far`} />
        ) : (
          confirmed && (
            <TimelineEvent
              title="Confirmed"
              detail={<span title={fullTime(c.confirmed_at)}>{signedUp ? `${inWords(confirmed.getTime() - signedUp.getTime())} later` : when(c.confirmed_at)}</span>}
            />
          )
        )}
        {c.unsubscribed_at && <TimelineEvent muted title="Unsubscribed" detail={when(c.unsubscribed_at)} />}
      </Timeline>
      {c.status === "unsubscribed" && !c.unsubscribed_at && (
        <p className="mt-3 text-xs text-faint">Unsubscribed before the time was recorded, so there is no date to show.</p>
      )}
    </>
  );
}

const KNOWN: Record<string, string> = { source: "Came from", utm_campaign: "Campaign" };

function Metadata({ c, listType }: { c: Contact; listType?: ListType }) {
  const [showRaw, setShowRaw] = useState(false);
  const meta = parseMetadata(c.metadata);
  const items: [string, string][] = [];
  if (meta.kind === "object") {
    // the two known keys lead, under plain names; the rest are shown as sent
    for (const key of Object.keys(KNOWN)) {
      const hit = meta.entries.find(([k]) => k === key);
      if (hit?.[1]) items.push([KNOWN[key], hit[1]]);
    }
    items.push(...meta.entries.filter(([k]) => !(k in KNOWN)));
  }
  if (listType === "waitlist" && c.position > 0) items.push(["Place in line", String(c.position)]);
  const hasRaw = meta.kind === "object" && meta.entries.length > 0;

  return (
    <div className="mt-[22px] border-t border-line pt-3.5">
      {meta.kind === "text" && <p className="mb-2 text-muted-foreground">This metadata isn't JSON, so it's shown as received.</p>}
      {!showRaw && items.length > 0 && <KeyValueList items={items} />}
      {meta.kind === "object" && meta.entries.length === 0 && (
        <p className={items.length ? "mt-2 text-faint" : "text-faint"}>No metadata was sent with this signup.</p>
      )}
      {(meta.kind === "text" || showRaw) && (
        <pre className="max-h-48 overflow-auto overscroll-contain rounded-lg bg-fill p-2.5 font-mono text-[11.5px] leading-relaxed break-words whitespace-pre-wrap select-text">
          {meta.kind === "text" ? meta.text : prettyMetadata(c.metadata)}
        </pre>
      )}
      {hasRaw && (
        <button
          type="button"
          aria-pressed={showRaw}
          onClick={() => setShowRaw((v) => !v)}
          className="mt-2.5 rounded text-xs font-medium text-brand-text hover:underline"
        >
          {showRaw ? "View as list" : "View raw JSON"}
        </button>
      )}
    </div>
  );
}

/** The pinned buttons. Keyed by contact, so a half-finished hold or "Sent" never carries over to the next one. */
function Actions({ c, deleting, onDelete }: { c: Contact; deleting: boolean; onDelete: (c: Contact) => Promise<void> }) {
  const toast = useToast();
  const resend = useResendContact();
  const confirm = useConfirmContact();
  const [sent, setSent] = useState(false);
  const [askDelete, setAskDelete] = useState(false);
  const [askResub, setAskResub] = useState(false);
  const ref = { listKey: c.list_key, email: c.email };
  // resending doesn't disable anything: a disabled button drops keyboard focus
  const busy = confirm.isPending || deleting;
  const fail = (e: unknown) => toast(e instanceof Error ? e.message : "Something went wrong", "err");

  useEffect(() => {
    if (!sent) return;
    const t = window.setTimeout(() => setSent(false), SENT_MS);
    return () => window.clearTimeout(t);
  }, [sent]);

  // the dialogs have no trigger for Radix to return focus to, so it would fall to the page behind
  const backToPanel = () => void window.setTimeout(() => document.activeElement === document.body && focusSidePanel(), 200);

  const doResend = () => {
    if (!sent && !resend.isPending) resend.mutate(ref, { onSuccess: () => setSent(true), onError: fail });
  };
  const doConfirm = () =>
    confirm.mutate(ref, {
      onSuccess: () => toast(c.status === "unsubscribed" ? `${c.email} is subscribed again` : `${c.email} confirmed`),
      onError: fail,
    });

  return (
    <footer className="side-foot">
      {c.status === "pending" && (
        <>
          <Btn variant="primary" onClick={doResend} disabled={busy}>
            <span className="swap">
              <span data-on={!sent || undefined}>{resend.isPending ? "Sending…" : "Resend confirmation"}</span>
              <span data-on={sent || undefined}>
                <CheckIcon />
                Sent
              </span>
            </span>
          </Btn>
          <span role="status" className="sr-only">
            {sent ? `Confirmation email sent to ${c.email}` : ""}
          </span>
          <Btn onClick={doConfirm} disabled={busy}>
            Confirm by hand
          </Btn>
        </>
      )}
      {c.status === "unsubscribed" && (
        <>
          <p className="text-xs text-muted-foreground">
            Confirming manually subscribes them again, and they will receive mail from this list. Only do it if they asked you to.
          </p>
          <Btn onClick={() => setAskResub(true)} disabled={busy}>
            Confirm by hand
          </Btn>
        </>
      )}
      <HoldButton label="Hold to delete" disabled={busy} onHold={() => void onDelete(c).catch(() => {})} onFallback={() => setAskDelete(true)} />
      <ConfirmDialog
        open={askResub}
        onOpenChange={(o) => {
          setAskResub(o);
          if (!o) backToPanel();
        }}
        title="Subscribe this contact again?"
        description={`${c.email} unsubscribed from ${c.list_name}. Confirming manually puts them back on the list as confirmed.`}
        confirmLabel="Confirm by hand"
        onConfirm={() => doConfirm()}
      />
      <ConfirmDialog
        open={askDelete}
        onOpenChange={(o) => {
          setAskDelete(o);
          if (!o) backToPanel();
        }}
        title={`Delete ${c.email}?`}
        description={`This removes them from ${c.list_name} for good. If they sign up again they start as a new, unconfirmed contact.`}
        confirmLabel="Delete contact"
        destructive
        onConfirm={() => onDelete(c)}
      />
    </footer>
  );
}

/**
 * The open contact. `fromRows` is the contact if the table already has it; otherwise
 * (deep link, other page, active filter) it is fetched by email.
 */
export function ContactPanel({
  target,
  fromRows,
  listType,
  deleting,
  intent,
  onClose,
  onEscape,
  onDelete,
  returnFocus,
}: {
  target: ContactRef | null;
  fromRows?: Contact;
  listType: (listKey: string) => ListType | undefined;
  deleting: boolean;
  intent: MutableRefObject<PanelIntent>;
  onClose: () => void;
  onEscape: () => boolean;
  onDelete: (c: Contact) => Promise<void>;
  returnFocus: (ref: ContactRef) => HTMLElement | null;
}) {
  // Still shown while the panel leaves, after the URL has let go of it.
  const lastTarget = useRef(target);
  if (target) lastTarget.current = target;
  const shown = lastTarget.current;

  const lookup = useContacts({ listKey: shown?.listKey, q: shown?.email, limit: 10 }, { enabled: !!target && !fromRows });
  const matches = (c: Contact | undefined) => !!c && c.list_key === shown?.listKey && c.email.toLowerCase() === shown?.email;
  const found = (matches(fromRows) ? fromRows : undefined) ?? lookup.data?.contacts.find(matches);
  // Keep showing the last version while a refetch swaps sources (e.g. a confirmed contact leaving a "pending" filter).
  const last = useRef<Contact | undefined>(undefined);
  if (found) last.current = found;
  const contact = found ?? (matches(last.current) ? last.current : undefined);
  const loading = !contact && (lookup.isPending || lookup.isFetching);
  const hours = contact?.status === "pending" ? hoursSince(contact.created_at) : null;

  return (
    <SidePanel
      open={!!target}
      contentKey={shown ? contactId(shown) : ""}
      label={contact ? `Contact ${contact.email}` : "Contact details"}
      intent={intent}
      onClose={onClose}
      onEscape={onEscape}
      returnFocus={() => (shown ? returnFocus(shown) : null)}
    >
      {shown && (
        <>
          <header className="side-head">
            <div className="min-w-0 flex-1">
              <h2>{contact?.email ?? shown.email}</h2>
              {contact ? <p>{contact.list_name}</p> : !loading && <p>Not found</p>}
            </div>
            <IconBtn
              label="Close details"
              className="rounded-full bg-fill"
              onClick={(e) => {
                intent.current = { pointer: e.detail > 0 };
                onClose();
              }}
            >
              <CloseIcon />
            </IconBtn>
          </header>
          <div className="side-body" data-panel-scroll key={`body:${contactId(shown)}`}>
            {contact ? (
              <>
                <ContactTimeline c={contact} />
                <Metadata c={contact} listType={listType(contact.list_key)} />
                {hours !== null && hours >= STALE_HOURS && <p className="mt-[18px] text-muted-foreground">The first email may have gone to spam.</p>}
              </>
            ) : loading ? (
              <div className="space-y-3" aria-busy aria-label="Loading contact">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-24 w-full" />
              </div>
            ) : (
              <p className="text-muted-foreground">
                {lookup.isError ? "Couldn't load this contact." : "This contact doesn't exist in that list. It may have been deleted or the link is wrong."}
              </p>
            )}
          </div>
          {contact && <Actions key={contactId(shown)} c={contact} deleting={deleting} onDelete={onDelete} />}
        </>
      )}
    </SidePanel>
  );
}
