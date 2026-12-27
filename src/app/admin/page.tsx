import Link from "next/link";

const CARDS = [
  { href: "/admin/dashboard", title: "Dashboard", text: "Marketplace health: users, gigs, offers, disputes, value and categories." },
  { href: "/admin/users", title: "Users", text: "Find a member by username, email or ID and see their record and gigs." },
  { href: "/admin/gigs", title: "Gigs", text: "Search gigs by ID, title, status or category." },
  { href: "/admin/notifications", title: "Notifications", text: "See what members were sent, and send a notice to the people affected." },
  { href: "/admin/templates", title: "Notice templates", text: "Edit the wording of the notices members get, with history and rollback." },
  { href: "/admin/admins", title: "Administrators", text: "Approve or decline a request for admin access." },
  { href: "/admin/settings", title: "Marketplace settings", text: "Turn a service on or off for new gigs, with a reason and an undo." },
  { href: "/admin/assisted", title: "Assisted posting", text: "Prepare a private draft for a member, who approves it before anything is posted." },
  { href: "/admin/safety", title: "Safety reports", text: "Reports about members and gigs: review, note, prioritise and close." },
  { href: "/admin/disputes", title: "Disputes", text: "Review reported disputes and close them." },
  { href: "/admin/catalog-exceptions", title: "Catalog", text: "Services waiting for a person to decide." },
  { href: "/admin/audit", title: "Audit log", text: "What each administrator searched, opened or changed." },
];

export default function AdminHome() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold">Admin</h1>
      <p className="text-sm text-neutral-500">Everything you open here that holds private details is recorded in the audit log under your name.</p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {CARDS.map((card) => (
          <li key={card.href}>
            <Link href={card.href} className="block h-full rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm hover:border-brand-300">
              <span className="font-semibold">{card.title}</span>
              <span className="mt-1 block text-sm text-neutral-600">{card.text}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
