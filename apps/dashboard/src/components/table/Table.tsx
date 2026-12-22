import type { HTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/**
 * Table primitives with real table semantics: faint 12px headings, one hairline between
 * rows, a rounded highlight.
 * `<TableScroll><Table><thead><tr><Th>…</Th></tr></thead><tbody><Tr>…<Td/></Tr></tbody></Table></TableScroll>`
 * TableScroll makes the table scroll horizontally on narrow screens.
 */
export function TableScroll({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("w-full min-w-0 max-w-full overflow-x-auto", className)} {...rest} />;
}

export function Table({ className, ...rest }: HTMLAttributes<HTMLTableElement>) {
  return <table className={cn("rows w-full border-separate border-spacing-0 text-[13px]", className)} {...rest} />;
}

export function Th({ className, right, ...rest }: ThHTMLAttributes<HTMLTableCellElement> & { right?: boolean }) {
  return (
    <th
      scope="col"
      className={cn(
        "h-8 border-b border-line px-2.5 text-xs font-[450] whitespace-nowrap text-faint",
        right ? "text-right" : "text-left",
        className,
      )}
      {...rest}
    />
  );
}

export function Td({ className, right, num, ...rest }: TdHTMLAttributes<HTMLTableCellElement> & { right?: boolean; num?: boolean }) {
  return (
    <td
      className={cn("h-[42px] border-b border-line px-2.5 whitespace-nowrap", (right || num) && "text-right", num && "tabular", className)}
      {...rest}
    />
  );
}

/** Row. The last one has no rule under it. */
export function Tr({ className, ...rest }: HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn("[&:last-child>td]:border-b-0 hover:[&>td]:bg-fill", className)} {...rest} />;
}
