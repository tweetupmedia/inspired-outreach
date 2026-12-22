import { db, getSetting, log } from "./db";

export const DOMAINS_PER_PRODUCT = 3;
export const MAILBOXES_PER_DOMAIN = 3;
const SENDER_FIRST_NAMES = ["anna", "mark", "sofia", "james", "nina", "leo", "maya", "sam", "eva"];

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

const STEM_DROP = /\b(for small business|services?|software|inc|ai)\b/g;

/** Domain word for a product: its saved stem, else its name, e.g. "Global EOR Services" -> globaleor. */
export function productStem(p: { name: string; domainStem: string | null }) {
  return slug(p.domainStem || p.name.toLowerCase().replace(STEM_DROP, "")) || slug(p.name);
}

/** Lookalike domains for one product, e.g. aircall -> getaircall.com, tryaircall.com, useaircall.com */
export async function suggestDomains(productId: string, count = DOMAINS_PER_PRODUCT) {
  const product = await db.product.findUniqueOrThrow({ where: { id: productId } });
  const base = productStem(product);
  const prefixes = ["get", "try", "use", "go", "hello", "team", "with", "meet"];
  const existing = new Set((await db.sendingDomain.findMany({ select: { domain: true } })).map((d) => d.domain));
  const out: string[] = [];
  for (const p of prefixes) {
    const d = `${p}${base}.com`;
    if (!existing.has(d)) out.push(d);
    if (out.length >= count) break;
  }
  return out;
}

/**
 * Makes sure a product has its own domain pool. Missing domains are proposed and an
 * approval is queued for each purchase. Nothing is bought without a human approving it.
 */
export async function ensureProductInfrastructure(productId: string) {
  const product = await db.product.findUniqueOrThrow({ where: { id: productId } });
  const live = await db.sendingDomain.count({ where: { productId, status: { not: "retired" } } });
  const missing = DOMAINS_PER_PRODUCT - live;
  if (missing <= 0) return 0;
  const names = await suggestDomains(productId, missing);
  for (const domain of names) {
    const d = await db.sendingDomain.create({ data: { domain, productId } });
    await db.approval.create({
      data: {
        kind: "domain_purchase",
        refId: d.id,
        title: `Buy sending domain ${domain}`,
        detail: `Lookalike domain used only for ${product.name} outreach. After purchase: SPF, DKIM, DMARC, a redirect to the main site, then ${MAILBOXES_PER_DOMAIN} mailboxes that warm up before any cold email.${product.own ? "" : " Check the partner program's terms allow a domain with their brand name in it."}`,
        costNote: "About US$10-15 a year at a registrar, or 1,500 Apollo credits a year. Non-refundable.",
      },
    });
  }
  await log("infra", `Proposed ${names.length} domains for ${product.name}`);
  return names.length;
}

/** Called once a domain is bought and DNS is set: queues mailbox creation for approval. */
export async function proposeMailboxes(domainId: string) {
  const domain = await db.sendingDomain.findUniqueOrThrow({ where: { id: domainId }, include: { mailboxes: true } });
  const need = MAILBOXES_PER_DOMAIN - domain.mailboxes.length;
  // The same senders (e.g. sagar@) can appear on every product's domains; names only need to be unique per domain.
  const used = new Set(domain.mailboxes.map((m) => m.senderName.toLowerCase()));
  const configured = (await getSetting("sender_names", "")).split(",").map((n) => slug(n)).filter(Boolean);
  const names = (configured.length ? configured : SENDER_FIRST_NAMES).filter((n) => !used.has(n)).slice(0, need);
  for (const n of names) {
    const mb = await db.mailbox.create({
      data: { address: `${n}@${domain.domain}`, senderName: n[0].toUpperCase() + n.slice(1), domainId },
    });
    await db.approval.create({
      data: {
        kind: "mailbox_create",
        refId: mb.id,
        title: `Create mailbox ${mb.address}`,
        detail: "Google Workspace or Microsoft 365 mailbox. Warm-up starts the day it goes live and runs at least 3 weeks before cold email.",
        costNote: "About US$7-8 a month per mailbox, plus the warm-up tool.",
      },
    });
  }
  return names.length;
}

/** Daily warm-up progression and health gate. */
export async function progressWarmup(now = new Date()) {
  const warming = await db.mailbox.findMany({ where: { status: { in: ["warming", "ready"] } } });
  for (const m of warming) {
    const unhealthy = m.bounceRate > 0.03 || m.spamRate > 0.003;
    if (unhealthy && m.status === "ready") {
      await db.mailbox.update({ where: { id: m.id }, data: { status: "warming", warmupStartedAt: now } });
      await log("warmup", `${m.address} paused for health (bounce ${m.bounceRate}, spam ${m.spamRate}); back to warm-up`, m.id);
      continue;
    }
    if (m.status === "warming" && m.warmupStartedAt) {
      const days = (now.getTime() - m.warmupStartedAt.getTime()) / 86_400_000;
      if (days >= m.warmupDays && !unhealthy) {
        await db.mailbox.update({ where: { id: m.id }, data: { status: "ready" } });
        await log("warmup", `${m.address} finished warm-up and is ready to send`, m.id);
      }
    }
  }
}

/** Cold-send cap ramps up over the first 10 days after warm-up ends. */
export function effectiveCap(m: { dailyCap: number; warmupStartedAt: Date | null; warmupDays: number }, now = new Date()) {
  if (!m.warmupStartedAt) return 0;
  const daysReady = (now.getTime() - m.warmupStartedAt.getTime()) / 86_400_000 - m.warmupDays;
  if (daysReady < 0) return 0;
  return Math.min(m.dailyCap, Math.max(10, Math.round(10 + (m.dailyCap - 10) * (daysReady / 10))));
}
