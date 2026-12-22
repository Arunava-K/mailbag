import type { ContactStatus } from "@/lib/api";
import { cn } from "@/lib/utils";
import { CheckIcon, CloseIcon } from "./icons";

/**
 * 14px status mark: grey check (confirmed), hollow orange ring (pending), grey x (unsubscribed).
 * Decorative; pair it with text, visible or screen-reader only.
 */
export function StatusGlyph({ status, className }: { status: ContactStatus; className?: string }) {
  return (
    <span aria-hidden data-glyph className={cn("grid size-3.5 shrink-0 place-items-center text-faint", className)}>
      {status === "confirmed" && <CheckIcon className="size-[13px] [stroke-width:1.9]" />}
      {status === "pending" && <i className="size-[9px] rounded-full border-[1.7px] border-brand" />}
      {status === "unsubscribed" && <CloseIcon className="size-[11px] [stroke-width:1.9]" />}
    </span>
  );
}
