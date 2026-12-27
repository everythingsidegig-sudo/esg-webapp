"use client";

import { useEffect, useState } from "react";
import CategoryBars from "@/components/CategoryBars";
import AdminExportButton from "@/components/AdminExportButton";
import { createClient } from "@/lib/supabase/client";
import { adminError } from "@/lib/admin";
import {
  MARKETS, MARKET_LABEL, METRICS, METRIC_BASIS, PERIODS, average, barWidth, completionRate, formatDuration, moneyText, percent, periodSummary, visibleCategories,
  type CategoryAnalytics, type CategorySort, type Dashboard,
} from "@/lib/admin-analytics";

const basisFrom = (basis: Dashboard["basis"]) => basis.from;
const basisTo = (basis: Dashboard["basis"]) => basis.to;
// The facts every export carries (spec 19): what it is, the date range and basis, market and time zone.
const basisMeta = (basis: Dashboard["basis"], report: string): [string, string][] => [
  ["Report", report], ["Date range (inclusive)", `${basis.from} to ${basis.to}`], ["Date basis", "Gig posting date (a posting cohort)"],
  ["Market", MARKET_LABEL[basis.market] ?? basis.market], ["Time zone", basis.timezone], ["Dashboard as of", basis.as_of],
];

const STATUS_LABEL: Record<string, string> = {
  saved_non_public: "Saved privately", active: "Active", in_progress: "In progress", awaiting_payment: "Awaiting payment", completed: "Completed",
  incomplete: "Incomplete", cancelled: "Cancelled", disputed: "Disputed", dispute_settled: "Dispute settled", dispute_admin_closed: "Admin closed",
};

// A figure card. A plain function (not a component) so each card is keyed by its label.
const stat = (label: string, value: string | number, help?: string) => (
  <div key={label} className="rounded-2xl border border-neutral-200 bg-white p-3">
    <dt className="text-xs font-medium uppercase tracking-wide text-neutral-500">{label}</dt>
    <dd className="mt-1 text-2xl font-extrabold tabular-nums">{value}</dd>
    {help && <p className="mt-1 text-xs text-neutral-500">{help}</p>}
  </div>
);

// ESG-OPS-001 sections 14-17: marketplace health for a chosen period and market, with each measure's basis stated.
export default function AdminDashboard() {
  const supabase = createClient();
  const [period, setPeriod] = useState("7d");
  const [market, setMarket] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [metric, setMetric] = useState("posted");
  const [sort, setSort] = useState<CategorySort>("order");
  const [showZero, setShowZero] = useState(true);
  const [result, setResult] = useState<{ key: string; dash: Dashboard | null; cats: CategoryAnalytics | null; error: string | null } | null>(null);
  const [reload, setReload] = useState(0);

  const customReady = period !== "custom" || (!!from && !!to && to >= from);
  const key = JSON.stringify([period, market, period === "custom" ? [from, to] : null, metric, reload]);
  // Loading is "the answer on screen is not for the current choices": nothing is set synchronously in the effect.
  const loading = customReady && result?.key !== key;
  const current = result && result.key === key ? result : null;
  const data = current?.dash ?? null;
  const categories = current?.cats ?? null;
  const error = current?.error ?? null;

  useEffect(() => {
    if (!customReady) return;
    let alive = true;
    const args = { p_period: period, p_from: period === "custom" ? from : null, p_to: period === "custom" ? to : null, p_market: market };
    Promise.all([
      supabase.rpc("admin_dashboard", args),
      supabase.rpc("admin_category_analytics", { ...args, p_metric: metric }),
    ]).then(([dash, cats]) => {
      if (!alive) return;
      const failure = dash.error ?? cats.error;
      if (failure) setResult({ key, dash: null, cats: null, error: adminError(failure) });
      else setResult({ key, dash: dash.data as Dashboard, cats: cats.data as CategoryAnalytics, error: null });
    }).catch(() => { if (alive) setResult({ key, dash: null, cats: null, error: adminError(null) }); });
    return () => { alive = false; };
  }, [supabase, period, market, from, to, metric, customReady, key]);

  const field = "min-h-11 rounded-xl border border-neutral-300 bg-white px-3 text-sm";
  const posted = data?.gigs.posted ?? 0;
  const trendMax = Math.max(1, ...(data?.trend.map((day) => Math.max(day.gigs, day.claims)) ?? [1]));
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-extrabold">Dashboard</h1>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium">Period
          <select value={period} onChange={(event) => setPeriod(event.target.value)} className={`${field} mt-1 block`}>
            {PERIODS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        {period === "custom" && <>
          <label className="text-sm font-medium">From<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className={`${field} mt-1 block`} /></label>
          <label className="text-sm font-medium">To<input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} className={`${field} mt-1 block`} /></label>
        </>}
        <label className="text-sm font-medium">Market
          <select value={market} onChange={(event) => setMarket(event.target.value)} className={`${field} mt-1 block`}>
            {MARKETS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => setReload((value) => value + 1)} disabled={loading} className="min-h-11 rounded-xl border border-neutral-300 bg-white px-4 text-sm font-medium disabled:opacity-60">Refresh</button>
      </div>
      {!customReady && <p role="status" className="text-sm text-neutral-500">Choose a start date and an end date that is not before it.</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {loading && <p className="text-neutral-500">Loading…</p>}

      {data && !error && (
        <>
          <p role="status" className="text-xs text-neutral-500">{periodSummary(data.basis)} {data.basis.market === "all" ? "All markets are reported on Edmonton time." : ""}</p>

          <section aria-label="Users" className="space-y-2">
            <h2 className="text-lg font-semibold">Users</h2>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {stat("Registered", data.users.registered_total, "All time. With a market chosen, members whose saved area is in it.")}
              {stat("New in period", data.users.new_in_period)}
              {stat("Active in period", data.users.active_in_period, "Posted a gig, sent an offer or sent a message.")}
              {stat("Suspended", data.users.suspended ?? "N/A", data.users.suspended == null ? "Suspension is not available yet." : undefined)}
            </dl>
          </section>

          <section aria-label="Gigs posted" className="space-y-2">
            <h2 className="text-lg font-semibold">Gigs posted in the period</h2>
            <p className="text-xs text-neutral-500">{METRIC_BASIS} A gig&apos;s publish time is not recorded, so its creation time is used and drafts are left out.</p>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {stat("Posted", data.gigs.posted)}
              {stat("Public", data.gigs.posted_public)}
              {stat("Direct / private", data.gigs.posted_direct)}
              {stat("Fixed / negotiable", `${data.gigs.fixed_price} / ${data.gigs.negotiable}`)}
            </dl>
            <ul aria-label="Posted gigs by current status" className="space-y-1">
              {Object.entries(data.gigs.by_status).sort((a, b) => b[1] - a[1]).map(([status, count]) => (
                <li key={status} className="grid grid-cols-[8rem_1fr_3rem] items-center gap-2 text-sm">
                  <span>{STATUS_LABEL[status] ?? status}</span>
                  <span aria-hidden="true" className="h-3 rounded-full bg-neutral-100"><span className="block h-3 rounded-full bg-brand-600" style={{ width: `${barWidth(count, posted)}%` }} /></span>
                  <span className="text-right font-semibold tabular-nums">{count}</span>
                </li>
              ))}
            </ul>
          </section>

          <section aria-label="Marketplace flow" className="space-y-2">
            <h2 className="text-lg font-semibold">Offers, matches and disputes</h2>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {stat("Active now", data.flow.active_now, "Snapshot, whenever posted.")}
              {stat("In progress now", data.flow.in_progress_now, "Snapshot, including awaiting payment.")}
              {stat("Offers sent", data.flow.claims_in_period, "Sent during the period, on any gig.")}
              {stat("Disputes opened", data.flow.disputes_opened_in_period, "Opened during the period.")}
              {stat("Completion rate", completionRate(data.gigs.by_status), "Completed out of Completed + Cancelled, posted in the period. Open and disputed gigs are left out.")}
              {stat("Matched (now)", percent(data.flow.cohort_matched_now, posted), "Posted gigs with a helper selected now.")}
              {stat("Ever matched", percent(data.flow.cohort_ever_matched, posted), "Approximate: includes gigs whose helper later left.")}
              {stat("Dispute rate", percent(data.flow.cohort_with_dispute, posted), "Posted gigs that have a dispute.")}
              {stat("Offers per gig", average(data.flow.cohort_claims, posted), "Offers on gigs posted in the period.")}
              {stat("Gigs with an offer", percent(data.flow.cohort_claimed, posted))}
              {stat("Time to first offer", formatDuration(data.flow.first_claim_seconds_median), `Median, gigs with an offer only. Average ${formatDuration(data.flow.first_claim_seconds_average)}. Measured from when the gig was created.`)}
            </dl>
          </section>

          <section aria-label="Daily activity" className="space-y-2">
            <h2 className="text-lg font-semibold">Day by day</h2>
            <ul className="space-y-1">
              {data.trend.map((day) => (
                <li key={day.date} className="grid grid-cols-[5.5rem_1fr_7rem] items-center gap-2 text-xs">
                  <span className="text-neutral-500">{day.date}</span>
                  <span aria-hidden="true" className="space-y-0.5">
                    <span className="block h-2 rounded-full bg-brand-600" style={{ width: `${barWidth(day.gigs, trendMax)}%` }} />
                    <span className="block h-2 rounded-full bg-amber-400" style={{ width: `${barWidth(day.claims, trendMax)}%` }} />
                  </span>
                  <span className="text-right tabular-nums">{day.gigs} gigs · {day.claims} offers</span>
                </li>
              ))}
            </ul>
          </section>

          <section aria-label="Gig value" className="space-y-2">
            <h2 className="text-lg font-semibold">Gig value (not ESG revenue)</h2>
            <p className="text-xs text-neutral-500">Value of gigs posted in the period, by work market and never added across currencies. Payments are reported by members and are not verified; a gig with no report is not a zero payment. ESG fees: not applicable. Edmonton is CAD and Bay Area is USD; the app does not store a currency per gig yet.</p>
            {data.finance.length === 0 ? <p className="text-sm text-neutral-500">No gigs posted in this period.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[34rem] text-left text-sm">
                  <thead><tr className="border-b border-neutral-200 text-xs text-neutral-500"><th className="py-1">Market</th><th>Posted</th><th>Posted value</th><th>Average</th><th>Agreed value</th><th>Reported paid</th></tr></thead>
                  <tbody>
                    {data.finance.map((row) => (
                      <tr key={row.market} className="border-b border-neutral-100">
                        <td className="py-1.5">{MARKET_LABEL[row.market] ?? row.market}</td>
                        <td>{row.posted}</td>
                        <td>{moneyText(row.posted_total, row.currency)}</td>
                        <td>{row.posted_total == null ? "—" : moneyText(Math.round((row.posted_total / Math.max(1, row.posted)) * 100) / 100, row.currency)}</td>
                        <td>{row.agreed > 0 ? `${moneyText(row.agreed_total, row.currency)} (${row.agreed} ${row.agreed === 1 ? "gig" : "gigs"})` : "—"}</td>
                        <td>{row.paid_reports > 0 ? `${moneyText(row.paid_total, row.currency)} (${row.paid_reports} ${row.paid_reports === 1 ? "report" : "reports"})` : "No reports"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <AdminExportButton kind="dashboard_finance" label="Export gig value (CSV)" fileBase="esg-gig-value" filters={{ period, market, from: basisFrom(data.basis), to: basisTo(data.basis) }}
              collect={async () => ({
                meta: basisMeta(data.basis, "Gig value by market and currency (not ESG revenue; payments are member-reported)"),
                headers: ["Market", "Currency", "Gigs posted", "Posted value", "Gigs with agreed value", "Agreed value", "Payment reports", "Reported paid", "Received reports", "Reported received"],
                rows: data.finance.map((row) => [MARKET_LABEL[row.market] ?? row.market, row.currency, row.posted, row.posted_total, row.agreed, row.agreed_total, row.paid_reports, row.paid_total, row.received_reports, row.received_total]),
              })} />
          </section>
        </>
      )}

      {categories && !error && (
        <section aria-label="Service categories" className="space-y-3">
          <h2 className="text-lg font-semibold">Gigs by category</h2>
          <p className="text-xs text-neutral-500">{METRIC_BASIS} Each gig counts once, under its main category; tags do not add to the totals. Child services are not recorded on gigs yet, so only parent categories are shown.</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm font-medium">Measure
              <select value={metric} onChange={(event) => setMetric(event.target.value)} className={`${field} mt-1 block`}>
                {METRICS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium">Order
              <select value={sort} onChange={(event) => setSort(event.target.value as CategorySort)} className={`${field} mt-1 block`}>
                <option value="order">Catalog order</option><option value="count">Most gigs first</option>
              </select>
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={showZero} onChange={(event) => setShowZero(event.target.checked)} /> Show categories with none</label>
          </div>
          <CategoryBars rows={visibleCategories(categories.categories, showZero, sort)} unclassified={categories.unclassified} total={categories.total} />
          <AdminExportButton kind="dashboard_categories" label="Export categories (CSV)" fileBase="esg-categories" filters={{ period, market, metric, from: basisFrom(categories.basis), to: basisTo(categories.basis) }}
            collect={async () => ({
              meta: [...basisMeta(categories.basis, `Gigs by category: ${metric}`), ["Counting rule", `${METRIC_BASIS} Each gig counts once, under its main category.`]],
              headers: ["Category ID", "Category", "Gigs"],
              rows: [...categories.categories.map((row) => [row.id, row.name, row.count]), ["", "Unclassified", categories.unclassified], ["", "Total", categories.total]],
            })} />
        </section>
      )}
    </div>
  );
}
