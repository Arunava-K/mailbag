import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Native <select> (see `.select` in index.css). Add `h-9 w-full` to sit beside form inputs. */
export const selectClass = "select";

/** Label + control + hint/error. `id` must match the control's id. */
export function Field({
  id,
  label,
  hint,
  error,
  optional,
  className,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string;
  optional?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={id} className="flex items-baseline gap-1.5 font-[550]">
        {label}
        {optional && <span className="text-xs font-[450] text-faint">optional</span>}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-hint`} className="text-xs text-faint">
            {hint}
          </p>
        )
      )}
    </div>
  );
}
