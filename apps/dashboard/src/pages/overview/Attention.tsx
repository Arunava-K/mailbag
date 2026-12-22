import { ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Btn, LinkBtn } from "@/components/Btn";
import { CheckIcon } from "@/components/icons";
import { UNDO_MS, useResend } from "@/components/shell/ResendProvider";
import type { MailList } from "@/lib/api";
import { agoShort, fmtNum } from "@/lib/format";
import { useBuildDrift } from "@/lib/queries";
import { Link } from "@/lib/router";
import { paths } from "@/lib/routes";
import { shortCommit } from "@/lib/version";

const DAY_MS = 86_400_000;

const people = (n: number) => `${fmtNum(n)} ${n === 1 ? "person" : "people"}`;

/** One state of the strip. All are stacked; only the current one is visible and reachable. */
function Face({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <div className="ov-face" data-on={on || undefined} inert={!on}>
      {children}
    </div>
  );
}

/** Drains over the undo window. Mounted per countdown, so it resumes mid-way after navigating back. */
function Ring({ since }: { since: number }) {
  const [elapsed] = useState(() => Date.now() - since);
  return (
    <svg className="ov-ring" viewBox="0 0 22 22" aria-hidden>
      <circle cx="11" cy="11" r="9" />
      <circle cx="11" cy="11" r="9" data-motion="keep" style={{ animation: `ov-ring ${UNDO_MS}ms linear -${elapsed}ms forwards` }} />
    </svg>
  );
}

/** "N people never confirmed", with Review and an undoable Resend. */
function ResendStrip({ stale }: { stale: number }) {
  const { state, reminder, start, undo, retry, dismiss, watch } = useResend();
  const root = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(watch, [watch]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Focus follows the swap: to Undo after Resend, back to Resend after Undo.
  const focus = useRef<"undo" | "send" | null>(null);
  // If the focused button leaves with its state, the strip keeps the keyboard's place.
  const held = useRef(false);
  held.current = !!root.current?.contains(document.activeElement);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    if (focus.current) el.querySelector<HTMLElement>(`[data-focus="${focus.current}"]`)?.focus({ preventScroll: true });
    else if (held.current) el.focus({ preventScroll: true });
    focus.current = null;
  }, [state.phase]);

  const reminded = reminder && now - reminder.at < DAY_MS ? reminder : null;
  const age = reminded ? agoShort(new Date(reminded.at).toISOString()) : "";
  const count = state.phase === "wait" || state.phase === "sending" ? state.count : 0;
  if (state.phase === "idle" && !stale) return null;

  return (
    <div ref={root} tabIndex={-1} className="ov-need">
      <p className="sr-only" role="status">
        {state.phase === "wait" && `Sending to ${people(count)} in ${UNDO_MS / 1000} seconds. Undo is available.`}
        {state.phase === "done" && `Sent to ${people(state.sent)}`}
        {state.phase === "partial" && `Sent to ${fmtNum(state.sent)} of ${fmtNum(state.total)}. ${state.why}`}
        {state.phase === "idle" && state.error}
      </p>
      <Face on={state.phase === "idle"}>
        <p>
          <b>{stale === 1 ? "1 person" : `${fmtNum(stale)} people`} never confirmed</b>
          {state.phase === "idle" && state.error ? (
            <span className="ov-why text-danger" title={state.error}>
              {state.error}
            </span>
          ) : reminded ? (
            `Reminded ${age === "now" ? "just now" : `${age} ago`}`
          ) : (
            "Signed up over two days ago."
          )}
        </p>
        <span className="ov-actions">
          <LinkBtn variant="ghost" to={paths.contacts({ stale: true })}>
            Review
          </LinkBtn>
          <Btn
            variant={reminded ? "default" : "primary"}
            data-focus="send"
            onClick={() => {
              focus.current = "undo";
              start(stale);
            }}
          >
            Resend to {fmtNum(stale)}
          </Btn>
        </span>
      </Face>
      <Face on={state.phase === "wait" || state.phase === "sending"}>
        {state.phase === "wait" && <Ring since={state.since} />}
        <p>
          <b>Sending to {people(count)}</b>
          {state.phase !== "sending"
            ? "Nothing has gone out yet."
            : state.sent === undefined
              ? "Sending now."
              : `${fmtNum(state.sent)} of ${fmtNum(state.count)} sent`}
        </p>
        {state.phase !== "sending" && (
          <span className="ov-actions">
            <Btn
              data-focus="undo"
              onClick={(e) => {
                // the second half of a double-click on Resend lands here
                if (e.detail > 1) return;
                focus.current = "send";
                undo();
              }}
            >
              Undo
            </Btn>
          </span>
        )}
      </Face>
      <Face on={state.phase === "done"}>
        <span className="ov-tick">
          <CheckIcon />
        </span>
        <p>
          <b>Sent to {people(state.phase === "done" ? state.sent : 0)}</b>
          Anyone who confirms will show up in the chart.
        </p>
      </Face>
      <Face on={state.phase === "partial"}>
        {state.phase === "partial" && (
          <>
            <p>
              <b>
                Sent to {fmtNum(state.sent)} of {fmtNum(state.total)}
              </b>
              <span className="ov-why" title={state.why}>
                {fmtNum(state.failed.length)} didn't go out. <span className="text-danger">{state.why}</span>
              </span>
            </p>
            <span className="ov-actions">
              <Btn variant="ghost" onClick={dismiss}>
                Dismiss
              </Btn>
              <Btn variant="primary" onClick={retry}>
                Retry {fmtNum(state.failed.length)}
              </Btn>
            </span>
          </>
        )}
      </Face>
    </div>
  );
}

/** What needs a hand: unconfirmed signups first, then quieter one-line warnings. Nothing when all is well. */
export function Attention({ lists }: { lists: MailList[] }) {
  const { apiBuild, dashboardBuild, drift } = useBuildDrift();
  const stale = lists.reduce((s, l) => s + l.stale_pending, 0);
  const failing = lists.filter((l) => (l.mail_failed ?? 0) > 0);
  const unsent = failing.reduce((s, l) => s + (l.mail_failed ?? 0), 0);
  const plain = lists.filter((l) => !l.welcome_subject.trim() || !l.welcome_body.trim());

  return (
    <>
      <ResendStrip stale={stale} />
      {(unsent > 0 || plain.length > 0 || drift) && (
        <ul className="ov-notes">
          {unsent > 0 && (
            <li>
              <Link to={paths.contacts({ mailFailed: true })}>
                <span>
                  <b className="!text-danger">
                    {unsent === 1 ? "1 confirmation email" : `${fmtNum(unsent)} confirmation emails`} didn't go out
                  </b>{" "}
                  {failing.map((l) => l.name).join(", ")}
                </span>
                <ChevronRight aria-hidden />
              </Link>
            </li>
          )}
          {plain.length > 0 && (
            <li>
              <Link to={plain.length === 1 ? paths.list(plain[0].list_key, "email") : paths.lists()}>
                <span>
                  <b>
                    {plain.length === 1 ? `${plain[0].name} uses` : `${fmtNum(plain.length)} lists use`} the default welcome email
                  </b>
                  {plain.length > 1 && ` ${plain.map((l) => l.name).join(", ")}`}
                </span>
                <ChevronRight aria-hidden />
              </Link>
            </li>
          )}
          {drift && (
            <li>
              <Link to={paths.settings()}>
                <span>
                  <b>Builds out of sync</b> API {shortCommit(apiBuild?.commit ?? "")}, dashboard {shortCommit(dashboardBuild.commit)}
                </span>
                <ChevronRight aria-hidden />
              </Link>
            </li>
          )}
        </ul>
      )}
    </>
  );
}
