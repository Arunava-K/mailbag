import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Neutral empty/error state. `compact` for use inside small panels. */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  compact,
  tone = "neutral",
  className,
}: {
  icon?: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  tone?: "neutral" | "error";
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center text-center", compact ? "px-4 py-8" : "px-6 py-[72px]", className)}>
      {Icon && <Icon aria-hidden className={cn("mb-3 size-5", tone === "error" ? "text-danger" : "text-faint")} />}
      <p className="text-[15px] font-semibold tracking-[-0.012em]">{title}</p>
      {description && <p className="mt-1 max-w-sm text-balance text-muted-foreground">{description}</p>}
      {action && <div className="mt-3.5 flex items-center gap-2">{action}</div>}
    </div>
  );
}
