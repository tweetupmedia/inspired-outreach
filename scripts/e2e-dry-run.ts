// End-to-end check without external APIs: fake an analysis, approve a plan,
// run infrastructure through approvals and warm-up, and send in dry-run mode.
import { db } from "../src/lib/db";
import { approvePlan, decide, markDomainActive, startWarmup } from "../src/lib/approvals";
import { tick } from "../src/lib/sequencer";
import { rankOptions } from "../src/lib/scoring";

function assert(c: unknown, m: string) { if (!c) { console.error("FAIL:", m); process.exit(1); } console.log("ok -", m); }

// Test clock: the next Friday after today (enrollments are stamped with the real time), 15:00 UTC.
const DAY = 86_400_000;
const fri = (() => { const d = new Date(Date.now() + DAY); d.setUTCHours(15, 0, 0, 0); while (d.getUTCDay() !== 5) d.setTime(d.getTime() + DAY); return d; })();
const at = (days: number, minutes = 0) => new Date(fri.getTime() + days * DAY + minutes * 60_000);

async function main() {
  // scoring rules
  const r = rankOptions([
    { productName: "Deel", conflictGroup: "EOR", trigger: 25, icp: 24, buyer: 14, blocker: 6, triggerConfirmed: false },
    { productName: "Oyster", conflictGroup: "EOR", trigger: 20, icp: 20, buyer: 14, blocker: 6, triggerConfirmed: false },
    { productName: "Navan", conflictGroup: "T&E", trigger: 30, icp: 22, buyer: 10, blocker: 6, triggerConfirmed: true },
  ]);
  assert(r.length === 2, "one product per conflict group");
  assert(r[0].productName === "Navan", "confirmed trigger ranks above a higher unconfirmed score");

  // catalog focus: only the 4 focus products are on, Global EOR Services is the own offer
  const { activeCatalogText } = await import("../src/lib/catalog");
  const cat = await activeCatalogText();
  assert(cat.products.map((p) => p.name).sort().join("|") === "Aircall|ClickUp|Global EOR Services|Salesforce For Small Business", "only the 4 focus products are on");
  assert(cat.text.includes("Global EOR Services (agency's OWN offer)") && !cat.text.includes("Deel"), "brain sees Global EOR Services as own offer, no partner EOR");
  assert((await db.product.count()) === 71, "other partners kept in catalog, switched off");
  const deel = await db.product.findUniqueOrThrow({ where: { name: "Global EOR Services" } });
  const account = await db.account.create({ data: { name: "Acme (test)", domain: "acme.test" } });
  const analysis = await db.analysis.create({
    data: { accountId: account.id, status: "done", summary: "Pitch Global EOR Services to the Head of People.", signals: [] },
  });
  const option = await db.option.create({
    data: {
      analysisId: analysis.id, productId: deel.id, rank: 1, scoreTotal: 87, scoreTrigger: 42, scoreIcp: 24, scoreBuyer: 15, scoreBlocker: 6,
      rationale: "test", personas: ["Head of People"],
      steps: [
        { dayOffset: 0, subject: "Hiring near your new data centres", body: "Hi {{first_name}}, ... [Sender name]" },
        { dayOffset: 3, subject: "", body: "Following up. [Sender name]" },
      ],
    },
  });
  const withEmail = await db.contact.create({ data: { accountId: account.id, firstName: "Casey", lastName: "S", title: "Head of People", email: "casey@example.com", emailStatus: "verified", needsEnrichment: false } });
  const plan = await db.plan.create({ data: { accountId: account.id, optionId: option.id, steps: option.steps as object, contactIds: [withEmail.id] } });

  await approvePlan(plan.id, "tester");
  const launch = await db.approval.findFirstOrThrow({ where: { kind: "campaign_launch", refId: plan.id } });
  const buys = await db.approval.findMany({ where: { kind: "domain_purchase", status: "pending" } });
  assert(buys.length === 3, `domain purchases queued for Global EOR Services (${buys.length})`);
  const eorDomains = (await db.sendingDomain.findMany({ where: { id: { in: buys.map((b) => b.refId) } } })).map((d) => d.domain).sort();
  assert(eorDomains.join(",") === "getglobaleor.com,tryglobaleor.com,useglobaleor.com", `per-product domains ${eorDomains.join(", ")}`);

  await decide(launch.id, true, "tester");
  const camp = await db.campaign.findUniqueOrThrow({ where: { planId: plan.id } });

  // Second product at the same account: Aircall to the VP of Sales, from Aircall's own domains.
  const aircall = await db.product.findUniqueOrThrow({ where: { name: "Aircall" } });
  const vp = await db.contact.create({ data: { accountId: account.id, firstName: "Jordan", lastName: "K", title: "VP of Sales", email: "jordan@example.com", emailStatus: "verified", needsEnrichment: false } });
  const opt2 = await db.option.create({
    data: { analysisId: analysis.id, productId: aircall.id, rank: 2, scoreTotal: 70, scoreTrigger: 30, scoreIcp: 20, scoreBuyer: 12, scoreBlocker: 8, rationale: "test", personas: ["VP of Sales"], contactIds: [vp.id],
      steps: [{ dayOffset: 0, subject: "Calls for the new sales team", body: "Hi {{first_name}}, ... [Sender name]" }] },
  });
  const plan2 = await db.plan.create({ data: { accountId: account.id, optionId: opt2.id, steps: opt2.steps as object, contactIds: [vp.id, withEmail.id] } });
  await approvePlan(plan2.id, "tester");
  const acDomains = (await db.sendingDomain.findMany({ where: { productId: aircall.id } })).map((d) => d.domain).sort();
  assert(acDomains.join(",") === "getaircall.com,tryaircall.com,useaircall.com", `Aircall gets its own domains (${acDomains.join(", ")})`);
  await decide((await db.approval.findFirstOrThrow({ where: { kind: "campaign_launch", refId: plan2.id } })).id, true, "tester");
  const camp2 = await db.campaign.findUniqueOrThrow({ where: { planId: plan2.id }, include: { enrollments: true } });
  assert(camp2.enrollments.length === 1 && camp2.enrollments[0].contactId === vp.id, "Aircall goes to the VP only; the CHRO already in the EOR sequence is skipped");
  let res = await tick(at(-2));
  const c1 = await db.campaign.findUniqueOrThrow({ where: { id: camp.id } });
  assert(c1.status === "waiting_for_mailboxes" && res.dry === 0, "no email before mailboxes are warm");

  for (const b of buys) {
    await decide(b.id, true, "tester");
    await markDomainActive(b.refId);
  }
  const mbApprovals = await db.approval.findMany({ where: { kind: "mailbox_create", status: "pending" } });
  assert(mbApprovals.length >= 9, `9 mailboxes proposed (${mbApprovals.length})`);
  for (const a of mbApprovals) {
    await decide(a.id, true, "tester");
    await startWarmup(a.refId);
  }
  // Pretend warm-up started 30 days ago.
  await db.mailbox.updateMany({ data: { warmupStartedAt: at(-38) } });
  res = await tick(at(0)); // Friday
  assert(res.dry === 1 && !res.live, "first email goes out as dry run once mailboxes are ready");
  const msg = await db.outboundMessage.findFirstOrThrow({ where: { enrollment: { campaignId: camp.id } } });
  assert(msg.body.startsWith("Hi Casey") && !msg.body.includes("[Sender name]"), "personalised body");
  res = await tick(at(0, 30));
  assert(res.dry === 0, "step 2 waits for its delay");
  res = await tick(at(3, 30));
  assert(res.dry === 1, "step 2 sends 3 days later");
  const en = await db.enrollment.findFirstOrThrow({ where: { campaignId: camp.id } });
  assert(en.status === "done", "sequence completes");
  const sentFrom = await db.outboundMessage.findMany({ select: { fromAddress: true } });
  assert(sentFrom.length > 0 && sentFrom.every((m) => /@(get|try|use)globaleor\.com$/.test(m.fromAddress)), "EOR emails only come from EOR domains");
  const c2 = await db.campaign.findUniqueOrThrow({ where: { id: camp2.id } });
  assert(c2.status === "waiting_for_mailboxes", "Aircall waits for its own warm mailboxes, never borrows EOR's");
  const { productStem } = await import("../src/lib/infra");
  assert(productStem({ name: "Salesforce For Small Business", domainStem: null }) === "salesforce", "Salesforce domain word");
  console.log("ALL PASSED");
  process.exit(0);
}
main();
