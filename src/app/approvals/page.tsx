import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { decide } from "@/lib/approvals";
import { currentUser } from "@/lib/user";

async function act(form: FormData) {
  "use server";
  await decide(String(form.get("id")), form.get("decision") === "approve", await currentUser());
  revalidatePath("/approvals");
}

const KIND: Record<string, string> = {
  campaign_launch: "Launch sequence",
  enrichment: "Email look-up",
  domain_purchase: "Buy domain",
  mailbox_create: "Create mailbox",
};

export default async function Approvals() {
  const [pending, recent] = await Promise.all([
    db.approval.findMany({ where: { status: "pending" }, orderBy: { createdAt: "asc" } }),
    db.approval.findMany({ where: { status: { not: "pending" } }, orderBy: { decidedAt: "desc" }, take: 20 }),
  ]);
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Approvals</h1>
      <p className="text-sm text-neutral-400">Everything that spends money or sends email waits here for a person.</p>
      {pending.map((a) => (
        <form key={a.id} action={act} className="card flex items-start justify-between gap-4">
          <input type="hidden" name="id" value={a.id} />
          <div>
            <div className="label">{KIND[a.kind] ?? a.kind}</div>
            <div className="font-medium">{a.title}</div>
            <div className="text-sm text-neutral-400">{a.detail}</div>
            {a.costNote && <div className="mt-1 text-sm text-amber-400">Cost: {a.costNote}</div>}
          </div>
          <div className="flex shrink-0 gap-2">
            <button name="decision" value="reject" className="btn-ghost">Reject</button>
            <button name="decision" value="approve" className="btn">Approve</button>
          </div>
        </form>
      ))}
      {!pending.length && <div className="card text-neutral-500">Nothing waiting.</div>}
      {recent.length > 0 && (
        <div className="card">
          <div className="label mb-2">Decided</div>
          {recent.map((a) => (
            <div key={a.id} className="text-sm">{a.title}: <span className="text-neutral-400">{a.status} by {a.decidedBy}</span></div>
          ))}
        </div>
      )}
    </div>
  );
}
