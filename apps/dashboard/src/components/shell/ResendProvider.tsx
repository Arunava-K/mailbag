import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, type BulkContact } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtNum } from "@/lib/format";
import { useResendMany } from "@/lib/queries";
import { useToast } from "@/lib/toast";

/** "never confirmed" means pending for longer than this */
const STALE_HOURS = 48;
/** the most contacts one page of the list returns */
const PAGE = 500;
export const UNDO_MS = 5000;
const STORE = "mb-resend-stale";

export type ResendState =
  | { phase: "idle"; error?: string }
  | { phase: "wait"; count: number; since: number }
  /** `sent` is missing until we know who is being sent to */
  | { phase: "sending"; count: number; sent?: number }
  | { phase: "done"; sent: number }
  | { phase: "partial"; sent: number; total: number; failed: BulkContact[]; why: string };

/** the last resend that reached anyone */
export interface Reminder {
  at: number;
  sent: number;
}

function readReminder(): Reminder | null {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "null") as Reminder | null;
    return v && typeof v.at === "number" ? v : null;
  } catch {
    return null;
  }
}

interface Resend {
  state: ResendState;
  reminder: Reminder | null;
  /** count down, then send to everyone who never confirmed */
  start: (count: number) => void;
  undo: () => void;
  /** send again to the ones that failed */
  retry: () => void;
  dismiss: () => void;
  /** the strip that shows progress registers itself; without it, results arrive as toasts */
  watch: () => () => void;
}

const Ctx = createContext<Resend | null>(null);

export function useResend(): Resend {
  const c = useContext(Ctx);
  if (!c) throw new Error("useResend must be used within ResendProvider");
  return c;
}

/**
 * "Resend to everyone who never confirmed". It lives in the shell so the undo countdown
 * survives navigation. Locking the dashboard unmounts it, which cancels a pending send.
 */
export function ResendProvider({ children }: { children: ReactNode }) {
  const { adminKey } = useAuth();
  const toast = useToast();
  const resendMany = useResendMany();
  const [state, setState] = useState<ResendState>({ phase: "idle" });
  const [reminder, setReminder] = useState(readReminder);
  // the ref is the truth: two clicks in one frame must not both see "idle"
  const current = useRef(state);
  const timer = useRef<number>(undefined);
  const watchers = useRef(0);

  const go = (next: ResendState) => {
    current.current = next;
    setState(next);
  };

  const finish = (next: ResendState) => {
    const away = watchers.current === 0;
    if (away) {
      if (next.phase === "done") toast(`Sent to ${fmtNum(next.sent)} ${next.sent === 1 ? "person" : "people"}`);
      else if (next.phase === "partial") toast(`Sent to ${fmtNum(next.sent)} of ${fmtNum(next.total)}. Retry from Overview.`, "err");
      else if (next.phase === "idle" && next.error) toast(next.error, "err");
    }
    go(away && next.phase === "done" ? { phase: "idle" } : next);
  };

  const deliver = async (targets: BulkContact[], total: number, already: number) => {
    const count = targets.length;
    go({ phase: "sending", count, sent: 0 });
    const r = await resendMany(targets, (sent) => go({ phase: "sending", count, sent }));
    const sent = r.ok;
    // confirmed or deleted since the list was read: nobody to retry
    const failed = r.failed.filter((f) => f.code || !["already confirmed", "unknown contact", "unknown list"].includes(f.error));
    const why = (failed.find((f) => f.code) ?? failed[0])?.error ?? "";
    total -= r.failed.length - failed.length;
    const reached = already + sent;
    if (sent > 0) {
      const last = { at: Date.now(), sent: reached };
      setReminder(last);
      try {
        localStorage.setItem(STORE, JSON.stringify(last));
      } catch {
        /* blocked storage: remembered until reload */
      }
    }
    if (!failed.length) finish(reached ? { phase: "done", sent: reached } : { phase: "idle", error: "Nobody is waiting any more" });
    else if (!reached) finish({ phase: "idle", error: `Nothing was sent. ${why}` });
    else finish({ phase: "partial", sent: reached, total, failed: failed.map(({ list_key, email }) => ({ list_key, email })), why });
  };

  const send = async () => {
    if (current.current.phase !== "wait") return;
    go({ phase: "sending", count: current.current.count });
    const targets: BulkContact[] = [];
    try {
      for (let offset = 0; ; offset += PAGE) {
        const page = await api.contacts(adminKey, { pendingOlderThan: STALE_HOURS, limit: PAGE, offset });
        targets.push(...page.contacts.map((c) => ({ list_key: c.list_key, email: c.email })));
        if (page.contacts.length < PAGE || targets.length >= page.total) break;
      }
    } catch (e) {
      return finish({ phase: "idle", error: `Nothing was sent: ${e instanceof Error ? e.message : "request failed"}` });
    }
    if (!targets.length) return finish({ phase: "idle", error: "Nobody is waiting any more" });
    await deliver(targets, targets.length, 0);
  };

  const busy = state.phase === "wait" || state.phase === "sending";
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const watch = useRef(() => {
    watchers.current++;
    return () => {
      watchers.current--;
      // "Sent to N people" is news once; coming back shows the reminder line instead
      if (current.current.phase === "done") go({ phase: "idle" });
    };
  }).current;

  // the countdown calls the latest closure, so it uses the current admin key
  const sendRef = useRef(send);
  sendRef.current = send;

  const value = useMemo<Resend>(
    () => ({
      state,
      reminder,
      watch,
      start: (count) => {
        if (current.current.phase !== "idle") return;
        go({ phase: "wait", count, since: Date.now() });
        timer.current = window.setTimeout(() => void sendRef.current(), UNDO_MS);
      },
      undo: () => {
        if (current.current.phase !== "wait") return;
        window.clearTimeout(timer.current);
        go({ phase: "idle" });
      },
      retry: () => {
        const s = current.current;
        if (s.phase !== "partial") return;
        go({ phase: "sending", count: s.failed.length });
        void deliver(s.failed, s.total, s.sent);
      },
      dismiss: () => go({ phase: "idle" }),
    }),
    // `deliver` is left out: it only closes over things that never change while mounted
    [state, reminder],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
