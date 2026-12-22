import type { SVGProps } from "react";
import { cn } from "@/lib/utils";

/** The prototype's own 16px line icons, used in the shell. Size them with a className. */
function icon(children: React.ReactNode) {
  return function Icon({ className, ...rest }: SVGProps<SVGSVGElement>) {
    return (
      <svg
        aria-hidden
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={cn("size-4 shrink-0", className)}
        {...rest}
      >
        {children}
      </svg>
    );
  };
}

export const BarsIcon = icon(<path d="M3 13V9M8 13V3M13 13V6.5" />);
export const PeopleIcon = icon(
  <>
    <circle cx="6.2" cy="5.5" r="2.5" />
    <path d="M1.7 13.2c.3-2.5 2-3.9 4.5-3.9s4.2 1.4 4.5 3.9M10.7 3.3a2.5 2.5 0 0 1 0 4.5M12.2 9.7c1.3.6 2 1.8 2.2 3.5" />
  </>,
);
export const ClockIcon = icon(
  <>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 4.7V8l2.2 1.5" />
  </>,
);
export const SearchIcon = icon(
  <>
    <circle cx="7" cy="7" r="4.5" />
    <path d="m10.4 10.4 3.3 3.3" />
  </>,
);
export const PlusIcon = icon(<path d="M8 3v10M3 8h10" />);
export const CloseIcon = icon(<path d="m4 4 8 8M12 4l-8 8" />);
export const CheckIcon = icon(<path d="m3.5 8.5 3 3 6-7" />);
export const LinesIcon = icon(<path d="M2.5 4h11M2.5 8h11M2.5 12h7" />);
export const SunIcon = icon(
  <>
    <circle cx="8" cy="8" r="2.8" />
    <path d="M8 1.5v1.2M8 13.3v1.2M1.5 8h1.2M13.3 8h1.2M3.4 3.4l.85.85M11.75 11.75l.85.85M3.4 12.6l.85-.85M11.75 4.25l.85-.85" />
  </>,
);
export const MoonIcon = icon(<path d="M13.3 9.6A5.7 5.7 0 0 1 6.4 2.7 5.7 5.7 0 1 0 13.3 9.6Z" />);
