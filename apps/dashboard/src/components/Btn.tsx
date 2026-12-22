import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";
import { Link, type LinkProps } from "@/lib/router";

export type BtnVariant = "default" | "primary" | "ghost" | "danger";
export type BtnSize = "md" | "sm";

/**
 * Button language: 32px (md) / 28px (sm). Ink for the one primary action, a soft fill
 * otherwise. `btnClass` is exported so links can look like buttons.
 */
export function btnClass({ variant = "default", size = "md" }: { variant?: BtnVariant; size?: BtnSize } = {}) {
  return cn(
    "inline-flex shrink-0 touch-manipulation select-none items-center justify-center gap-1.5 whitespace-nowrap font-[550]",
    "transition-transform duration-[140ms] ease-out active:scale-[.97]",
    "disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-[15px] [&_svg]:shrink-0",
    size === "md" ? "h-8 rounded-[9px] px-[13px] text-[13px]" : "h-7 rounded-lg px-2.5 text-xs [&_svg]:size-3.5",
    variant === "default" && "bg-fill-2 text-foreground hover:bg-[color-mix(in_srgb,var(--fill-2),var(--text)_4%)]",
    variant === "primary" && "bg-ink text-on-ink shadow-ink hover:bg-ink/90",
    variant === "ghost" && "text-muted-foreground hover:bg-fill hover:text-foreground",
    variant === "danger" && "text-danger hover:bg-danger-soft",
  );
}

interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: BtnVariant;
  size?: BtnSize;
}

/** `<Btn variant="primary">Save</Btn>` */
export const Btn = forwardRef<HTMLButtonElement, BtnProps>(function Btn(
  { variant, size, className, type = "button", ...rest },
  ref,
) {
  return <button ref={ref} type={type} className={cn(btnClass({ variant, size }), className)} {...rest} />;
});

export function LinkBtn({ variant, size, className, ...rest }: LinkProps & { variant?: BtnVariant; size?: BtnSize }) {
  return <Link className={cn(btnClass({ variant, size }), className)} {...rest} />;
}

/** Square icon-only button. `label` is required (aria-label). */
export const IconBtn = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { label: string }>(
  function IconBtn({ label, className, type = "button", ...rest }, ref) {
    return (
      <button
        ref={ref}
        type={type}
        aria-label={label}
        className={cn(
          "grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition-transform duration-[140ms] ease-out hover:bg-fill-2 hover:text-foreground active:scale-[.92] disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-[15px]",
          className,
        )}
        {...rest}
      />
    );
  },
);
