import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils";
import { SearchIcon } from "./icons";
import { Kbd } from "./Kbd";

/**
 * Toolbar filter field. Carries `data-page-filter`, so pressing "/" anywhere focuses it
 * (see lib/shortcuts). Render at most one per page.
 */
export const FilterInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function FilterInput(
  { className, ...rest },
  ref,
) {
  return (
    <label
      className={cn(
        "flex h-8 w-full cursor-text items-center gap-[7px] rounded-[9px] bg-fill px-2.5 text-faint focus-within:ring-2 focus-within:ring-brand sm:w-[230px]",
        className,
      )}
    >
      <SearchIcon className="size-3.5" />
      <input
        ref={ref}
        data-page-filter
        type="search"
        className="h-full min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-faint focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
        {...rest}
      />
      <Kbd aria-hidden className="max-sm:hidden">/</Kbd>
    </label>
  );
});
