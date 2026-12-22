import Link from "next/link";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { tick } from "@/lib/sequencer";

async function runNow() {
  "use server";
  await tick();
  revalidatePath("/campaigns");
}

export default async function Campaigns() {
  const campaigns = await db.campaign.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      product: true,
      plan: { include: { account: true, option: { include: { product: true } } } },
      enrollments: { include: { contact: true, messages: { orderBy: { createdAt: "desc" } } } },
    },
  });
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Sequences</h1>
        <form action={runNow}><button className="btn-ghost">Run scheduler now</button></form>
      </div>
      {campaigns.map((c) => (
        <div key={c.id} className="card space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <Link href={`/accounts/${c.plan.accountId}`} className="text-lg font-semibold hover:underline">{c.plan.account.name}</Link>
              <span className="ml-2 text-neutral-400">{c.plan.option.product.name}</span>
            </div>
            <span className="pill bg-neutral-700">{c.status.replaceAll("_", " ")}</span>
          </div>
          {c.status === "waiting_for_mailboxes" && (
            <div className="text-sm text-amber-400">Waiting for warm mailboxes on {c.product.name}&apos;s domains. See Domains & mailboxes.</div>
          )}
          <table className="w-full text-sm">
            <thead className="text-left text-neutral-500"><tr><th>Contact</th><th>Step</th><th>Next send</th><th>Status</th><th>Last message</th></tr></thead>
            <tbody>
              {c.enrollments.map((e) => (
                <tr key={e.id} className="border-t border-neutral-800 align-top">
                  <td className="py-2">{e.contact.firstName} {e.contact.lastName}<div className="text-neutral-500">{e.contact.email ?? "no email yet"}</div></td>
                  <td>{e.nextStep}</td>
                  <td>{e.nextSendAt?.toISOString().slice(0, 16).replace("T", " ") ?? "-"}</td>
                  <td>{e.status}</td>
                  <td>{e.messages[0] ? <details><summary className="cursor-pointer">{e.messages[0].mode}: {e.messages[0].subject}</summary><pre className="whitespace-pre-wrap text-neutral-400">{e.messages[0].body}</pre></details> : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {!campaigns.length && <div className="card text-neutral-500">No sequences yet. Approve a plan on an account, then approve its launch.</div>}
    </div>
  );
}
