import Link from "next/link";
import { db } from "@/lib/db";

const NAV = [
  { href: "/", label: "Home" },
  { href: "/accounts", label: "Accounts" },
  { href: "/campaigns", label: "Sequences" },
  { href: "/approvals", label: "Approvals" },
  { href: "/infrastructure", label: "Domains & mailboxes" },
  { href: "/products", label: "Products" },
];

export default async function Sidebar() {
  const pending = await db.approval.count({ where: { status: "pending" } });
  return (
    <aside className="w-56 shrink-0 border-r border-neutral-800 bg-neutral-950 p-3 flex flex-col gap-1">
      <div className="px-2 py-3 text-lg font-semibold tracking-tight">Inspired Outreach</div>
      {NAV.map((n) => (
        <Link key={n.href} href={n.href} className="flex items-center justify-between rounded-md px-2 py-1.5 text-sm text-neutral-300 hover:bg-neutral-800">
          {n.label}
          {n.href === "/approvals" && pending > 0 && (
            <span className="rounded-full bg-amber-500 px-1.5 text-xs font-medium text-black">{pending}</span>
          )}
        </Link>
      ))}
    </aside>
  );
}
