import Link from "next/link";
import { db, sendingEnabled } from "@/lib/db";

export default async function Home() {
  const [accounts, plans, campaigns, approvals, ready, warming, sent, dry, activity] = await Promise.all([
    db.account.count(),
    db.plan.count({ where: { status: "approved" } }),
    db.campaign.count({ where: { status: "active" } }),
    db.approval.count({ where: { status: "pending" } }),
    db.mailbox.count({ where: { status: "ready" } }),
    db.mailbox.count({ where: { status: "warming" } }),
    db.outboundMessage.count({ where: { mode: "sent" } }),
    db.outboundMessage.count({ where: { mode: "dry_run" } }),
    db.activity.findMany({ orderBy: { createdAt: "desc" }, take: 15 }),
  ]);
  const live = await sendingEnabled();
  const tiles = [
    { label: "Accounts analyzed", value: accounts, href: "/accounts" },
    { label: "Approved plans", value: plans, href: "/accounts" },
    { label: "Sequences sending", value: campaigns, href: "/campaigns" },
    { label: "Waiting on you", value: approvals, href: "/approvals" },
    { label: "Mailboxes ready / warming", value: `${ready} / ${warming}`, href: "/infrastructure" },
    { label: live ? "Emails sent" : "Emails (dry run)", value: live ? sent : dry, href: "/campaigns" },
  ];
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Home</h1>
        <span className={`pill ${live ? "bg-green-600" : "bg-neutral-700"}`}>{live ? "Live sending" : "Dry run: nothing is emailed"}</span>
      </div>
      <div className="grid grid-cols-3 gap-4">
        {tiles.map((t) => (
          <Link key={t.label} href={t.href} className="card hover:border-neutral-600">
            <div className="label">{t.label}</div>
            <div className="mt-2 text-3xl font-semibold">{t.value}</div>
          </Link>
        ))}
      </div>
      <div className="card">
        <div className="label mb-3">Recent activity</div>
        <ul className="space-y-1.5 text-sm">
          {activity.map((a) => (
            <li key={a.id} className="flex gap-3">
              <span className="w-36 shrink-0 text-neutral-500">{a.createdAt.toISOString().slice(0, 16).replace("T", " ")}</span>
              <span>{a.message}</span>
            </li>
          ))}
          {!activity.length && <li className="text-neutral-500">Nothing yet. Start by analyzing a company under Accounts.</li>}
        </ul>
      </div>
    </div>
  );
}
