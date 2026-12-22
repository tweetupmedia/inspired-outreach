// Checks per-product buyer search and the auto look-up cap with a stubbed Apollo API (no credits used).
import { db, setSetting } from "../src/lib/db";

function assert(c: unknown, m: string) { if (!c) { console.error("FAIL:", m); process.exit(1); } console.log("ok -", m); }
let matches = 0;
globalThis.fetch = (async (url: string, init: { body: string }) => {
  const body = JSON.parse(init.body);
  if (url.endsWith("/mixed_people/api_search")) {
    const t = body.person_titles[0] as string;
    const people = [1, 2, 3].map((i) => ({ id: `${t}-${i}`, first_name: `${t.split(" ")[0]}${i}`, title: t }));
    return new Response(JSON.stringify({ people }));
  }
  matches++;
  return new Response(JSON.stringify({ person: { id: body.id, email: `${body.id.replace(/\W/g, "")}@acme.test`, email_status: "verified" } }));
}) as typeof fetch;

async function main() {
  process.env.APOLLO_API_KEY = "stub";
  const { findBuyers } = await import("../src/lib/analyze");
  const [eor, ac] = await Promise.all(["Global EOR Services", "Aircall"].map((n) => db.product.findUniqueOrThrow({ where: { name: n } })));
  const account = await db.account.create({ data: { name: "Acme (buyers test)", domain: "acme.test" } });
  const an = await db.analysis.create({ data: { accountId: account.id, status: "done" } });
  const base = { rank: 1, scoreTotal: 80, scoreTrigger: 40, scoreIcp: 20, scoreBuyer: 10, scoreBlocker: 10, rationale: "t", steps: [] };
  const o1 = await db.option.create({ data: { ...base, analysisId: an.id, productId: eor.id, personas: ["CHRO"] } });
  const o2 = await db.option.create({ data: { ...base, rank: 2, analysisId: an.id, productId: ac.id, personas: ["VP Sales"] } });

  await setSetting("auto_enrich", "off");
  await findBuyers(account.id, "acme.test", an.id);
  const [r1, r2] = await Promise.all([o1, o2].map((o) => db.option.findUniqueOrThrow({ where: { id: o.id } })));
  const t1 = await db.contact.findMany({ where: { id: { in: r1.contactIds } } });
  const t2 = await db.contact.findMany({ where: { id: { in: r2.contactIds } } });
  assert(t1.every((c) => c.title === "CHRO") && t2.every((c) => c.title === "VP Sales") && t1.length === 3, "each product gets its own buyers");
  assert(matches === 0, "no credits spent with auto look-ups off");

  await setSetting("auto_enrich", "on"); await setSetting("auto_enrich_max", "3");
  await findBuyers(account.id, "acme.test", an.id);
  const withEmail = await db.contact.findMany({ where: { accountId: account.id, email: { not: null } }, orderBy: { title: "asc" } });
  assert(matches === 3 && withEmail.length === 3, `cap respected: ${matches} look-ups`);
  assert(withEmail.some((c) => c.title === "CHRO") && withEmail.some((c) => c.title === "VP Sales"), "top buyer of each product looked up first");
  await setSetting("auto_enrich", "off");
  console.log("ALL PASSED");
  process.exit(0);
}
main();
