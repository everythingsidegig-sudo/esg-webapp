"use client";

import { paymentMethodLabel, pickableMethods } from "@/lib/payment-methods";

// A claim (or an answer to a request) picks exactly one of the methods the gig offers. Nothing is
// shown for a gig that lists none, such as one posted before payment methods existed.
export default function PaymentMethodChoice({ offered, value, onChange, disabled = false, name = "payment-method" }: {
  offered: readonly string[] | null | undefined;
  value: string | null;
  onChange: (next: string) => void;
  disabled?: boolean;
  name?: string;
}) {
  const methods = pickableMethods(offered);
  if (methods.length === 0) return null;
  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="text-sm font-medium">Payment method</legend>
      <div className="mt-1 space-y-1">
        {methods.map((method) => (
          <label key={method} className="flex min-h-11 items-center gap-2 text-sm">
            <input type="radio" name={name} checked={value === method} onChange={() => onChange(method)} />
            {paymentMethodLabel(method)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
