// ESG-PAY-001 v0.4. The six ways a gig can be paid, in the order the form shows them. The first five are
// direct between the two people; ESG only records the choice and the completion reports. Pay through ESG
// needs a payment provider (hold, capture, payout, refund) that has not been chosen yet, so it is listed
// but cannot be picked. migration 0048 enforces everything here too.
export const PAYMENT_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "zelle", label: "Zelle" },
  { value: "interac_e_transfer", label: "Interac e-Transfer" },
  { value: "cash_app", label: "Cash App" },
  { value: "paypal", label: "PayPal" },
  { value: "pay_through_esg", label: "Pay through ESG", comingSoon: true },
] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number]["value"];

const KNOWN: readonly string[] = PAYMENT_METHODS.map((method) => method.value);
const AVAILABLE: readonly string[] = PAYMENT_METHODS.filter((method) => !("comingSoon" in method)).map((method) => method.value);

export const NO_PAYMENT_METHOD = "Choose at least one payment method.";
export const PICK_PAYMENT_METHOD = "Choose a payment method.";

export function paymentMethodLabel(value: string | null | undefined): string {
  return PAYMENT_METHODS.find((method) => method.value === value)?.label ?? "";
}

// "Cash, Zelle" -- empty for a gig posted before payment methods existed.
export function paymentMethodsLabel(values: readonly string[] | null | undefined): string {
  return (values ?? []).map(paymentMethodLabel).filter(Boolean).join(", ");
}

export function isAvailableMethod(value: string): boolean {
  return AVAILABLE.includes(value);
}

// What can be ticked on the Post a Gig form: only available methods, in the fixed order.
export function toggleMethod(current: readonly string[], value: string): string[] {
  if (!isAvailableMethod(value)) return [...current];
  const next = current.includes(value) ? current.filter((item) => item !== value) : [...current, value];
  return KNOWN.filter((item) => next.includes(item));
}

// A stored or typed list cleaned up the way the database does it: known methods only, once each, in order.
export function cleanMethods(values: unknown): string[] {
  const list = Array.isArray(values) ? values.filter((item): item is string => typeof item === "string") : [];
  return KNOWN.filter((item) => list.includes(item));
}

// The methods someone can pick on a gig: what it offers, minus anything not available yet. A gig posted
// before this feature offers none, and then nothing has to be picked.
export function pickableMethods(offered: readonly string[] | null | undefined): string[] {
  return cleanMethods(offered).filter(isAvailableMethod);
}

// The method to start from: the only one when there is just one to pick, otherwise none yet.
export function defaultPick(offered: readonly string[] | null | undefined): string | null {
  const list = pickableMethods(offered);
  return list.length === 1 ? list[0] : null;
}

// Why a claim or answer cannot be sent yet, or null. A gig that lists no methods needs none.
export function paymentPickProblem(offered: readonly string[] | null | undefined, picked: string | null | undefined): string | null {
  const list = pickableMethods(offered);
  if (list.length === 0) return null;
  return picked && list.includes(picked) ? null : PICK_PAYMENT_METHOD;
}
