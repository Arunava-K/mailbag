import { useId } from "react";
import { cn } from "@/lib/utils";

/** The app icon (index.html carries the same drawing as the favicon). Decorative: pair with the name. */
export function Logo({ size = 26, className }: { size?: number; className?: string }) {
  // Each copy needs its own gradient: one defined inside a hidden element would not paint.
  const gradient = `logo-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg
      aria-hidden
      viewBox="0 0 28 28"
      width={size}
      height={size}
      className={cn("block shrink-0 drop-shadow-[0_1px_1.5px_var(--logo-shadow)]", className)}
    >
      <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
        <stop stopColor="var(--logo-from)" />
        <stop offset="1" stopColor="var(--logo-to)" />
      </linearGradient>
      <path fill={`url(#${gradient})`} d="M14 0C24.6 0 28 3.4 28 14S24.6 28 14 28 0 24.6 0 14 3.4 0 14 0Z" />
      <path d="M10.4 9.5V9a3.6 3.6 0 0 1 7.2 0v.5" fill="none" stroke="var(--logo-paper)" strokeWidth="1.6" strokeLinecap="round" />
      <rect x="6" y="9.3" width="16" height="12.2" rx="3" fill="var(--logo-paper)" />
      <path d="m6.7 11 6 4.7c.8.6 1.8.6 2.6 0l6-4.7" fill="none" stroke="var(--logo-flap)" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}
