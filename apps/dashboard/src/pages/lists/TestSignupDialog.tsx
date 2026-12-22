import { useState, type FormEvent } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Btn, LinkBtn } from "@/components/Btn";
import { Field } from "@/components/Field";
import type { MailList } from "@/lib/api";
import { useTestSignup } from "@/lib/queries";
import { paths } from "@/lib/routes";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function Form({ list, onClose }: { list: MailList; onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ status: string; email: string } | null>(null);
  const signup = useTestSignup();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const v = email.trim().toLowerCase();
    if (!EMAIL.test(v)) {
      setError("Enter a valid email address.");
      return;
    }
    setError("");
    try {
      const res = await signup.mutateAsync({ listKey: list.list_key, email: v });
      setResult({ status: res.status, email: v });
    } catch (err) {
      setError(err instanceof Error ? err.message : "The signup failed.");
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <Field
        id="ts-email"
        label="Email address"
        error={error}
        hint="Goes through the same public endpoint as your form, tagged source “dashboard-test”."
      >
        <Input
          id="ts-email"
          type="email"
          autoFocus
          autoComplete="off"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setResult(null);
          }}
          placeholder="you@example.com"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "ts-email-error" : "ts-email-hint"}
        />
      </Field>
      {result && (
        <p role="status" className="rounded-[10px] bg-fill px-3 py-2 text-xs">
          {result.status === "confirmed"
            ? `${result.email} is already confirmed on this list.`
            : `${result.email} is now pending, and its confirmation email is being sent. Open the contact to see whether it went out, or to confirm it by hand.`}{" "}
          <LinkBtn to={paths.contact(list.list_key, result.email)} variant="ghost" size="sm" onClick={onClose} className="-my-1 text-brand-text">
            Open contact
          </LinkBtn>
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Btn variant="ghost" onClick={onClose}>{result ? "Done" : "Cancel"}</Btn>
        <Btn type="submit" variant="primary" disabled={signup.isPending}>
          {signup.isPending ? "Sending…" : "Send test signup"}
        </Btn>
      </div>
    </form>
  );
}

export function TestSignupDialog({ list, open, onOpenChange }: { list: MailList; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton className="sm:max-w-[420px]">
        <div className="space-y-0.5 pr-8">
          <DialogTitle className="text-[17px] font-[640] tracking-[-0.017em]">Test signup</DialogTitle>
          <DialogDescription>
            Sign an address up to “{list.name}” to try the double opt-in flow end to end.
          </DialogDescription>
        </div>
        {open && <Form list={list} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
