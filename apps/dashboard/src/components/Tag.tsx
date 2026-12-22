import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** 20px soft chip: `<Tag>SMTP</Tag>`. */
export function Tag({ className, ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded-md bg-fill px-[7px] text-[11.5px] font-medium whitespace-nowrap text-muted-foreground",
        className,
      )}
      {...rest}
    />
  );
}
