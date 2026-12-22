import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { CheckIcon, CloseIcon } from "@/components/icons";

type Kind = "ok" | "err";
interface ToastItem {
  id: number;
  msg: string;
  kind: Kind;
  /** on its way out; kept in the DOM while it leaves */
  leaving?: boolean;
}
export type ToastFn = (msg: string, kind?: Kind) => void;

const Ctx = createContext<ToastFn>(() => {});
const EXIT_MS = 170;

export function useToast(): ToastFn {
  return useContext(Ctx);
}

/** One toast at a time: a new one takes the old one's place. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const id = useRef(0);

  const sweep = useCallback(() => setTimeout(() => setItems((t) => t.filter((x) => !x.leaving)), EXIT_MS), []);
  const dismiss = useCallback(
    (i: number) => {
      setItems((t) => t.map((x) => (x.id === i ? { ...x, leaving: true } : x)));
      sweep();
    },
    [sweep],
  );
  const toast = useCallback<ToastFn>(
    (msg, kind = "ok") => {
      const n = ++id.current;
      setItems((t) => [...t.map((x) => ({ ...x, leaving: true })), { id: n, msg, kind }]);
      sweep();
      setTimeout(() => dismiss(n), kind === "err" ? 6500 : 3200);
    },
    [dismiss, sweep],
  );

  return (
    <Ctx.Provider value={toast}>
      {children}
      <div
        className="pointer-events-none fixed right-[18px] bottom-[calc(var(--tabbar-space)+16px)] z-[70] grid justify-items-end max-sm:right-4 max-sm:left-4 max-sm:justify-items-center"
        role="region"
        aria-label="Notifications"
      >
        {items.map((t) => (
          <div
            key={t.id}
            role={t.kind === "err" ? "alert" : "status"}
            data-leaving={t.leaving || undefined}
            className="toast pointer-events-auto flex max-w-[min(360px,100%)] items-center gap-[9px] self-end rounded-xl bg-ink py-2 pr-2 pl-3 font-[520] text-on-ink shadow-toast [grid-area:1/1]"
          >
            {t.kind === "err" ? (
              <TriangleAlert className="size-[15px] shrink-0" aria-hidden />
            ) : (
              <CheckIcon className="size-[15px] [stroke-width:2]" />
            )}
            <span className="min-w-0 [overflow-wrap:anywhere]">{t.msg}</span>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss notification"
              className="grid size-6 shrink-0 place-items-center rounded-md opacity-70 hover:opacity-100"
            >
              <CloseIcon className="size-3" />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
