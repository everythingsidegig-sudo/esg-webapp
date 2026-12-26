"use client";

import { showingRange } from "@/lib/admin";

// Previous / Next for an admin result list, with "Showing 1–25 of 140".
export default function AdminPager({ offset, shown, total, pageSize, busy, onPage }: {
  offset: number; shown: number; total: number; pageSize: number; busy: boolean; onPage: (offset: number) => void;
}) {
  const btn = "min-h-11 rounded-xl border border-neutral-300 bg-white px-4 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50";
  return (
    <div className="flex items-center justify-between gap-2">
      <p role="status" className="text-sm text-neutral-500">{showingRange(offset, shown, total)}</p>
      <div className="flex gap-2">
        <button type="button" className={btn} disabled={busy || offset === 0} onClick={() => onPage(Math.max(0, offset - pageSize))}>Previous</button>
        <button type="button" className={btn} disabled={busy || offset + shown >= total} onClick={() => onPage(offset + pageSize)}>Next</button>
      </div>
    </div>
  );
}
