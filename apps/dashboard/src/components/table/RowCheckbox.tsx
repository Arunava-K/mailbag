import { cn } from "@/lib/utils";
import { CheckIcon } from "../icons";

/**
 * 16px checkbox, ink when checked. The real input is invisible and larger than the box,
 * so it is easy to hit. `onToggle(shiftKey)` receives the shift state for range-select.
 */
export function RowCheckbox({
  checked,
  onToggle,
  label,
  className,
}: {
  checked: boolean;
  onToggle: (shiftKey: boolean) => void;
  label: string;
  className?: string;
}) {
  return (
    <span className={cn("relative inline-grid size-4 shrink-0 align-middle", className)}>
      <input
        type="checkbox"
        checked={checked}
        aria-label={label}
        onChange={() => {}}
        onClick={(e) => onToggle(e.shiftKey)}
        className="peer absolute -inset-2 m-0 cursor-pointer opacity-0"
      />
      <span
        aria-hidden
        className={cn(
          "pointer-events-none grid size-4 place-items-center rounded-[5px] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring",
          checked ? "bg-ink text-on-ink" : "shadow-[inset_0_0_0_1.5px_var(--line),inset_0_0_0_1.5px_var(--line)]",
        )}
      >
        {checked && <CheckIcon className="size-[11px] [stroke-width:2.6]" />}
      </span>
    </span>
  );
}
