import type { ReactNode } from "react";
import { Link, useIsActive } from "@/lib/router";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Tooltip around a single child (used by the collapsed rail and icon buttons). */
export function Tip({
  label,
  keys,
  side = "right",
  children,
}: {
  label: string;
  keys?: string;
  side?: "right" | "top" | "bottom";
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} sideOffset={8} className="flex items-center gap-2">
        {label}
        {keys && <span className="text-[11px] opacity-70">{keys}</span>}
      </TooltipContent>
    </Tooltip>
  );
}

const current =
  "aria-[current=page]:bg-nav-on aria-[current=page]:text-foreground aria-[current=page]:shadow-1 aria-[current=page]:hover:bg-nav-on";

/** Look of every expanded sidebar row, links and buttons alike. */
export const navRow = cn(
  "group/item flex h-[30px] w-full shrink-0 items-center gap-[9px] rounded-lg px-2 text-left font-medium text-muted-foreground",
  "transition-transform duration-[140ms] ease-out hover:bg-fill hover:text-foreground active:scale-[.985]",
  current,
);

/** Expanded sidebar link. `right` renders trailing content. */
export function NavItem({
  to,
  icon,
  label,
  right,
  exact,
  className,
}: {
  to: string;
  icon?: ReactNode;
  label: string;
  right?: ReactNode;
  exact?: boolean;
  className?: string;
}) {
  const active = useIsActive(to, exact);
  return (
    <Link to={to} aria-current={active ? "page" : undefined} className={cn(navRow, className)}>
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {right}
    </Link>
  );
}

/** Square rail control, shared by its links and buttons. */
export const railItem = cn(
  "relative grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground",
  "transition-transform duration-[140ms] ease-out hover:bg-fill hover:text-foreground active:scale-[.94]",
  current,
);

/** Collapsed-rail icon link with tooltip. */
export function RailLink({
  to,
  label,
  keys,
  exact,
  children,
}: {
  to: string;
  label: string;
  keys?: string;
  exact?: boolean;
  children: ReactNode;
}) {
  const active = useIsActive(to, exact);
  return (
    <Tip label={label} keys={keys}>
      <Link to={to} aria-label={label} aria-current={active ? "page" : undefined} className={railItem}>
        {children}
      </Link>
    </Tip>
  );
}
