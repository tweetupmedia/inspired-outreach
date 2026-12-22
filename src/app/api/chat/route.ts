import Anthropic from "@anthropic-ai/sdk";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";
const client = new Anthropic();

async function context(accountId: string) {
  if (accountId) {
    const a = await db.account.findUnique({
      where: { id: accountId },
      include: {
        analyses: { orderBy: { createdAt: "desc" }, take: 1, include: { options: { include: { product: true } } } },
        contacts: true,
        plans: { include: { campaign: true, option: { include: { product: true } } } },
      },
    });
    if (!a) return "Account not found.";
    const an = a.analyses[0];
    return JSON.stringify({
      account: { name: a.name, domain: a.domain, context: a.context },
      summary: an?.summary, signals: an?.signals, research: an?.research?.slice(0, 6000),
      options: an?.options.map((o) => ({ product: o.product.name, group: o.product.conflictGroup, total: o.scoreTotal, trigger: o.scoreTrigger, icp: o.scoreIcp, buyer: o.scoreBuyer, blocker: o.scoreBlocker, rationale: o.rationale })),
      contacts: a.contacts.map((c) => ({ name: `${c.firstName} ${c.lastName ?? ""}`, title: c.title, hasEmail: !!c.email })),
      plans: a.plans.map((p) => ({ product: p.option.product.name, status: p.status, campaign: p.campaign?.status })),
    });
  }
  const [accounts, approvals, mailboxes] = await Promise.all([
    db.account.findMany({ take: 30, orderBy: { createdAt: "desc" }, include: { analyses: { take: 1, orderBy: { createdAt: "desc" }, include: { options: { take: 1, orderBy: { rank: "asc" }, include: { product: true } } } } } }),
    db.approval.findMany({ where: { status: "pending" } }),
    db.mailbox.groupBy({ by: ["status"], _count: true }),
  ]);
  return JSON.stringify({
    accounts: accounts.map((a) => ({ name: a.name, status: a.analyses[0]?.status, top: a.analyses[0]?.options[0]?.product.name, score: a.analyses[0]?.options[0]?.scoreTotal })),
    pendingApprovals: approvals.map((x) => x.title),
    mailboxes,
  });
}

export async function POST(req: Request) {
  const { messages, accountId } = (await req.json()) as { messages: Anthropic.MessageParam[]; accountId?: string };
  const ctx = await context(accountId ?? "");
  const stream = client.messages.stream({
    model: "claude-opus-5-5",
    max_tokens: 8000,
    output_config: { effort: "low" },
    system: `You are the agent inside an agency's outreach platform. Answer the rep's questions about accounts, product fit, contacts, sequences and approvals using only the data below. Be brief and plain. If something isn't in the data, say so. You cannot send email or approve anything; point the rep to the Approvals page.\n\nData:\n${ctx}`,
    messages,
  });
  const body = new ReadableStream({
    async start(controller) {
      const enc = new TextEncoder();
      stream.on("text", (t) => controller.enqueue(enc.encode(t)));
      try {
        await stream.finalMessage();
      } catch (e) {
        controller.enqueue(enc.encode(`\n[error: ${(e as Error).message}]`));
      }
      controller.close();
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
