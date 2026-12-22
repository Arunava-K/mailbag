import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** Keyboard hint: plain faint text. */
export function Kbd({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <kbd className={cn("font-sans text-[11px] leading-none font-medium tracking-[0.01em] text-faint", className)} {...rest} />;
}

export const isMac = typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
export const modKey = isMac ? "⌘" : "Ctrl";
export const modK = isMac ? "⌘K" : "Ctrl K";
