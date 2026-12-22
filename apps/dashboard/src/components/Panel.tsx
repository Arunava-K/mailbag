import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Hairline-bordered surface. Wrap forms and settings groups in it. */
export function Panel({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <section className={cn("rounded-xl border border-line bg-panel", className)} {...rest} />;
}

/**
 * Panel header. `sub` is faint small text next to the title,
 * `actions` (and children) sit on the right.
 */
export function PanelHeader({
  title,
  sub,
  actions,
  className,
  children,
}: {
  title: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <header className={cn("flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 border-b border-line-2 px-3.5 py-1.5", className)}>
      <h2 className="text-sm font-[620] tracking-[-0.012em]">{title}</h2>
      {sub !== undefined && <span className="text-xs text-faint">{sub}</span>}
      <span className="flex-1" />
      {children}
      {actions}
    </header>
  );
}
