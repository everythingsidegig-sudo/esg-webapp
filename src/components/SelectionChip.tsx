import type { KeyboardEventHandler, ReactNode } from "react";
import Icon, { type IconName } from "@/components/Icon";

type SelectionChipProps = {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
  role?: "radio";
  tabIndex?: number;
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>;
  // A catalog tile (icon above the name), like the Services Selection categories, instead of a round chip.
  icon?: string;
};

// Native buttons provide Enter/Space activation and inherit disabled fieldsets.
// The parent owns selection, allowing either one value or multiple values.
export default function SelectionChip({ selected, onClick, children, role, tabIndex, onKeyDown, icon }: SelectionChipProps) {
  if (icon !== undefined) {
    return <button type="button" role={role} aria-pressed={role === "radio" ? undefined : selected}
      aria-checked={role === "radio" ? selected : undefined} tabIndex={tabIndex} onKeyDown={onKeyDown} onClick={onClick}
      className={`flex h-full min-h-24 w-full flex-col items-start justify-between gap-2 rounded-2xl border p-3 text-left shadow-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-60 ${selected
        ? "border-brand-700 bg-brand-50 ring-2 ring-brand-700"
        : "border-neutral-200 bg-white enabled:hover:border-brand-300 enabled:hover:shadow-md"}`}>
      <span aria-hidden="true" className={`flex h-10 w-10 items-center justify-center rounded-2xl ${selected ? "bg-brand-700 text-white" : "bg-brand-50 text-brand-700"}`}>
        {icon ? <Icon name={icon as IconName} className="h-6 w-6" /> : null}
      </span>
      <span className="text-sm font-medium leading-snug [overflow-wrap:anywhere]">{children}</span>
    </button>;
  }
  return <button type="button" role={role} aria-pressed={role === "radio" ? undefined : selected}
    aria-checked={role === "radio" ? selected : undefined} tabIndex={tabIndex} onKeyDown={onKeyDown} onClick={onClick}
    className={`relative inline-flex min-h-12 max-w-full items-center justify-center rounded-full border px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-60 ${selected
      ? "border-brand-700 bg-brand-700 text-white enabled:hover:bg-brand-800"
      : "border-neutral-300 bg-neutral-50 text-neutral-700 enabled:hover:border-brand-700 enabled:hover:bg-brand-50"}`}>
    <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
  </button>;
}
