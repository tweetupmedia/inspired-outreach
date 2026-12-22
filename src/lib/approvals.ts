import { db, log } from "./db";
import { ensureProductInfrastructure } from "./infra";
import { enrichPerson } from "./apollo";

/** Paid Apollo look-up for the given contacts; only called after approval or with auto look-ups switched on. */
export async function enrichContacts(contactIds: string[]) {
  const contacts = await db.contact.findMany({ where: { id: { in: contactIds }, needsEnrichment: true } });
  let found = 0;
  for (const c of contacts) {
    if (!c.apolloId) continue;
    try {
      const p = await enrichPerson(c.apolloId);
      await db.contact.update({
        where: { id: c.id },
        data: p?.email
          ? { email: p.email, emailStatus: p.email_status ?? null, lastName: p.last_name ?? c.lastName, needsEnrichment: false }
          : { emailStatus: "not_found", needsEnrichment: false },
      });
      if (p?.email) {
        found++;
        await db.enrollment.updateMany({ where: { contactId: c.id, status: "active", nextSendAt: null }, data: { nextSendAt: new Date() } });
      }
    } catch (e) {
      await log("apollo", `Email look-up failed for ${c.firstName}: ${(e as Error).message}`, c.id);
    }
  }
  return { tried: contacts.length, found };
}

/** Contacts already in a running sequence, so one person never gets two pitches at once. */
export async function busyContactIds(contactIds: string[]) {
  const rows = await db.enrollment.findMany({
    where: { contactId: { in: contactIds }, status: "active", campaign: { status: { in: ["waiting_for_mailboxes", "active"] } } },
    select: { contactId: true },
  });
  return new Set(rows.map((r) => r.contactId));
}

/** Rep approves the plan: queue a launch approval, enrichment for contacts without emails, and the product's infrastructure. */
export async function approvePlan(planId: string, by: string) {
  const plan = await db.plan.update({
    where: { id: planId },
    data: { status: "approved", approvedAt: new Date(), approvedBy: by },
    include: { option: { include: { product: true } }, account: true },
  });
  const product = plan.option.product;
  const contacts = await db.contact.findMany({ where: { id: { in: plan.contactIds } } });
  const needEnrich = contacts.filter((c) => c.needsEnrichment);
  if (needEnrich.length) {
    await db.approval.create({
      data: {
        kind: "enrichment",
        refId: plan.id,
        title: `Look up ${needEnrich.length} email address${needEnrich.length > 1 ? "es" : ""} for ${plan.account.name}`,
        detail: needEnrich.map((c) => `${c.firstName} ${c.lastName ?? ""}, ${c.title ?? ""}`).join("; "),
        costNote: `Apollo credits: about ${needEnrich.length} (1 per person found).`,
      },
    });
  }
  await db.approval.create({
    data: {
      kind: "campaign_launch",
      refId: plan.id,
      title: `Launch ${plan.option.product.name} sequence to ${plan.account.name}`,
      detail: `${(plan.steps as unknown[]).length} emails to ${contacts.length} contact(s), sent only from ${product.name}'s own warm mailboxes.`,
    },
  });
  await ensureProductInfrastructure(product.id);
  await log("plan", `Plan approved by ${by}: ${plan.option.product.name} for ${plan.account.name}`, plan.id);
}

export async function decide(approvalId: string, approve: boolean, by: string) {
  const a = await db.approval.update({
    where: { id: approvalId },
    data: { status: approve ? "approved" : "rejected", decidedAt: new Date(), decidedBy: by },
  });
  if (!approve) {
    if (a.kind === "domain_purchase") await db.sendingDomain.update({ where: { id: a.refId }, data: { status: "retired" } });
    await log("approval", `Rejected: ${a.title}`, a.id);
    return;
  }
  switch (a.kind) {
    case "domain_purchase":
      // Purchase runs through the registrar the agency uses; the domain stays here until marked active.
      await db.sendingDomain.update({ where: { id: a.refId }, data: { status: "purchase_requested" } });
      break;
    case "mailbox_create":
      await db.mailbox.update({ where: { id: a.refId }, data: { status: "pending" } });
      break;
    case "enrichment": {
      const plan = await db.plan.findUniqueOrThrow({ where: { id: a.refId } });
      await enrichContacts(plan.contactIds);
      await db.approval.update({ where: { id: a.id }, data: { status: "done" } });
      break;
    }
    case "campaign_launch": {
      const plan = await db.plan.findUniqueOrThrow({ where: { id: a.refId }, include: { option: { include: { product: true } } } });
      const busy = await busyContactIds(plan.contactIds);
      const contacts = await db.contact.findMany({ where: { id: { in: plan.contactIds.filter((id) => !busy.has(id)) }, optedOut: false } });
      if (busy.size) await log("campaign", `${busy.size} contact(s) skipped: already in another running sequence`, plan.id);
      await db.campaign.create({
        data: {
          planId: plan.id,
          productId: plan.option.product.id,
          enrollments: {
            create: contacts.map((c) => ({ contactId: c.id, nextSendAt: c.email ? new Date() : null })),
          },
        },
      });
      await db.approval.update({ where: { id: a.id }, data: { status: "done" } });
      break;
    }
  }
  await log("approval", `Approved by ${by}: ${a.title}`, a.id);
}

/** Operator confirms a domain is bought and DNS (SPF, DKIM, DMARC) is set. */
export async function markDomainActive(domainId: string) {
  await db.sendingDomain.update({ where: { id: domainId }, data: { status: "active", dnsVerified: true } });
  const { proposeMailboxes } = await import("./infra");
  await proposeMailboxes(domainId);
}

/** Operator confirms a mailbox exists and is connected to the warm-up tool. */
export async function startWarmup(mailboxId: string, smtp?: { host?: string; port?: number; user?: string; passEnv?: string }) {
  await db.mailbox.update({
    where: { id: mailboxId },
    data: {
      status: "warming",
      warmupStartedAt: new Date(),
      smtpHost: smtp?.host || undefined,
      smtpPort: smtp?.port || undefined,
      smtpUser: smtp?.user || undefined,
      smtpPassEnv: smtp?.passEnv || undefined,
    },
  });
  await log("warmup", `Warm-up started for mailbox ${mailboxId}`, mailboxId);
}
