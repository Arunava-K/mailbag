import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { ContactStatus } from "@/lib/api";
import { StatusGlyph } from "./StatusGlyph";

/** Only pending asks for attention, so only pending is coloured. */
const tone: Record<ContactStatus, string> = {
  confirmed: "text-muted-foreground",
  pending: "font-[530] text-brand-text",
  unsubscribed: "text-faint",
};
export const statusText: Record<ContactStatus, string> = {
  confirmed: "Confirmed",
  pending: "Pending",
  unsubscribed: "Unsubscribed",
};

/** Glyph + text for a contact status. */
export function StatusLabel({
  status,
  children,
  className,
}: {
  status: ContactStatus;
  /** override the default text */
  children?: ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 align-middle text-xs", tone[status], className)}>
      <StatusGlyph status={status} />
      {children ?? statusText[status]}
    </span>
  );
}
