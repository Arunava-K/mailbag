import { useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Btn } from "./Btn";

/**
 * Confirmation for destructive or bulk actions.
 * `onConfirm` may return a promise; the dialog shows a busy state and closes on success.
 * If it throws, the dialog stays open (surface the error with a toast in the caller).
 * Focus starts on Cancel.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Confirm",
  destructive,
  confirmDisabled,
  onConfirm,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  /** keep the confirm button disabled (e.g. until a name is typed) */
  confirmDisabled?: boolean;
  onConfirm: () => void | Promise<void>;
  children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch {
      /* caller reports the error; keep the dialog open */
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent showCloseButton={false} className="gap-4 sm:max-w-[380px]">
        <div className="space-y-1">
          <DialogTitle className="text-[17px] leading-[1.3] font-[640] tracking-[-0.017em] break-words">{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </div>
        {children}
        <div className="mt-1 flex justify-end gap-2">
          <Btn variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Btn>
          <Btn
            variant="primary"
            className={destructive ? "bg-danger text-on-danger hover:bg-danger/90" : undefined}
            onClick={run}
            disabled={busy || confirmDisabled}
          >
            {busy ? "Working…" : confirmLabel}
          </Btn>
        </div>
      </DialogContent>
    </Dialog>
  );
}
