import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Notice box: neutral for information, faint orange when it needs `attention`, faint red when something `failed`. */
export function Callout({ icon, attention, failed, children }: { icon?: ReactNode; attention?: boolean; failed?: boolean; children: ReactNode }) {
  const tone = failed ? "text-danger" : attention ? "text-brand-text" : "text-muted-foreground";
  return (
    <div className={cn("flex gap-2.5 rounded-[10px] px-3 py-2.5 text-xs leading-relaxed", failed ? "bg-danger-soft" : attention ? "bg-brand-soft" : "bg-fill")}>
      {icon && <span className={cn("mt-px shrink-0 [&_svg]:size-[15px]", tone)}>{icon}</span>}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** Vertical timeline. Children are <TimelineEvent/>. */
export function Timeline({ children }: { children: ReactNode }) {
  return <ol className="flex flex-col tabular">{children}</ol>;
}

/** `hollow` marks a step still being waited on, `muted` one that ended the subscription. */
export function TimelineEvent({
  title,
  detail,
  hollow,
  muted,
}: {
  title: ReactNode;
  detail?: ReactNode;
  hollow?: boolean;
  muted?: boolean;
}) {
  return (
    <li className="group/event relative pb-5 pl-[26px] last:pb-0">
      <span
        aria-hidden
        className={cn(
          "absolute top-1 left-0.5 size-[11px] rounded-full",
          hollow ? "shadow-[inset_0_0_0_2px_var(--brand)]" : muted ? "bg-faint" : "bg-brand",
        )}
      />
      <span aria-hidden className="absolute top-[19px] bottom-0 left-[7px] w-px bg-line group-last/event:hidden" />
      <b className="block font-[580] tracking-[-0.004em]">{title}</b>
      {detail && <span className="block text-xs text-muted-foreground">{detail}</span>}
    </li>
  );
}

/** Definition list, label left and value right: `<KeyValueList items={[["Came from","/pricing"]]} />`. */
export function KeyValueList({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="m-0 grid gap-[7px]">
      {items.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4">
          <dt className="shrink-0 text-muted-foreground">{k}</dt>
          <dd className="m-0 min-w-0 text-right font-[520] [overflow-wrap:anywhere]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
