"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import AuthGuard from "@/components/AuthGuard";
import { createClient } from "@/lib/supabase/client";
import { setRefusalReporter, refusalArea } from "@/lib/admin-refusals";

const LINKS = [
  { href: "/admin", label: "Home" },
  { href: "/admin/dashboard", label: "Dashboard" },
  { href: "/admin/users", label: "Users" },
  { href: "/admin/gigs", label: "Gigs" },
  { href: "/admin/assisted", label: "Assisted" },
  { href: "/admin/safety", label: "Safety" },
  { href: "/admin/notifications", label: "Notices" },
  { href: "/admin/disputes", label: "Disputes" },
  { href: "/admin/catalog-exceptions", label: "Catalog" },
  { href: "/admin/templates", label: "Templates" },
  { href: "/admin/admins", label: "Admins" },
  { href: "/admin/settings", label: "Settings" },
  { href: "/admin/audit", label: "Audit log" },
];

// The Admin Portal frame. Only administrators see anything inside it. This check is a courtesy: every admin
// database function refuses non-administrators on its own, so hiding the pages is not the protection.
function AdminFrame({ children }: { children: React.ReactNode }) {
  const supabase = createClient();
  const pathname = usePathname();
  const [allowed, setAllowed] = useState<boolean | null>(null);

  useEffect(() => {
    let alive = true;
    // A refusal rolls back its own log entry, so refusals the pages receive are reported separately and kept. The same
    // page and reason is reported once a minute at most.
    const seen = new Map<string, number>();
    const report = (area: string, code: string, message: string) => {
      const key = `${area}|${code}|${message}`;
      const last = seen.get(key) ?? 0;
      if (Date.now() - last < 60_000) return;
      seen.set(key, Date.now());
      void Promise.resolve(supabase.rpc("log_refused_admin_attempt", { p_area: area, p_code: code, p_message: message })).catch(() => {});
    };
    const stop = setRefusalReporter(report);
    supabase.rpc("is_esg_admin").then(({ data, error }) => {
      if (!alive) return;
      setAllowed(!error && data === true);
      if (!error && data === false) report(refusalArea(typeof window === "undefined" ? "/" : window.location.pathname), "42501", "Opened the admin area without admin access");
    });
    return () => { alive = false; stop(); };
  }, [supabase]);

  if (allowed === null) return <p className="text-neutral-500">Loading…</p>;
  if (!allowed) return <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">This area is for ESG administrators only. <Link href="/admin-access" className="font-medium underline">Ask for admin access</Link></p>;
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <nav aria-label="Admin" className="flex flex-wrap gap-1 rounded-2xl bg-neutral-100 p-1">
        {LINKS.map((link) => {
          const active = link.href === "/admin" ? pathname === "/admin" : pathname.startsWith(link.href);
          return <Link key={link.href} href={link.href} aria-current={active ? "page" : undefined}
            className={`min-h-11 rounded-xl px-3 py-2.5 text-sm font-semibold ${active ? "bg-white text-brand-700 shadow-sm" : "text-neutral-600 hover:text-neutral-900"}`}>{link.label}</Link>;
        })}
      </nav>
      {children}
    </div>
  );
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <AuthGuard><AdminFrame>{children}</AdminFrame></AuthGuard>;
}
