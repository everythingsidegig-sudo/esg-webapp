"use client";

import { PAYMENT_METHODS, toggleMethod } from "@/lib/payment-methods";

// Post a Gig: "Payment Methods", six independent checkboxes (ESG-PAY-001 §4). Pay through ESG is shown
// but cannot be ticked until a payment provider is in place.
export default function PaymentMethodsField({ selected, onChange, disabled = false }: {
  selected: readonly string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="text-sm font-medium">Payment Methods</legend>
      <p className="text-sm text-neutral-500">Select all payment methods you can offer.</p>
      <div className="mt-2 space-y-1">
        {PAYMENT_METHODS.map((method) => {
          const soon = "comingSoon" in method;
          return (
            <label key={method.value} className={`flex min-h-11 items-center gap-2 text-sm ${soon ? "text-neutral-400" : ""}`}>
              <input type="checkbox" checked={!soon && selected.includes(method.value)} disabled={soon}
                onChange={() => onChange(toggleMethod(selected, method.value))} />
              {method.label}
              {soon && <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-500">Coming soon</span>}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
