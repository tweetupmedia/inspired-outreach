import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { db, getSetting, log } from "./db";
import { activeCatalogText } from "./catalog";
import { rankOptions, WEIGHTS } from "./scoring";
import { apolloConfigured, searchPeople } from "./apollo";

const MODEL = "claude-opus-5-5";
const FALLBACK = { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };

const client = new Anthropic();

const AnalysisSchema = z.object({
  companyName: z.string(),
  domain: z.string().describe("Primary website domain, e.g. example.com, or empty if unknown"),
  summary: z.string().describe("One sentence: what to pitch, to whom, and the trigger"),
  signals: z.array(
    z.object({
      label: z.string().describe("Short label, e.g. Funding, Expansion, Hiring"),
      detail: z.string(),
      date: z.string().describe("Date of the event, YYYY-MM-DD or empty"),
      sourceUrl: z.string().describe("URL of the page this fact came from, or empty if unverified"),
    }),
  ),
  candidates: z.array(
    z.object({
      productName: z.string().describe("Exact product name from the catalog"),
      trigger: z.number().int().describe(`0-${WEIGHTS.trigger}: strength of a live buying trigger for this product`),
      icp: z.number().int().describe(`0-${WEIGHTS.icp}: fit with the product's best-fit account`),
      buyer: z.number().int().describe(`0-${WEIGHTS.buyer}: are the buyer personas present and findable`),
      blocker: z.number().int().describe(`0-${WEIGHTS.blocker}: ${WEIGHTS.blocker} means no known blocker (rival already in use, etc.)`),
      triggerConfirmed: z.boolean().describe("true only if the trigger is backed by a sourced fact"),
      rationale: z.string().describe("Two sentences: why this product, and why it beats its conflict-group rivals"),
      personas: z.array(z.string()).describe("3-6 job titles to target for this product at this company"),
      steps: z
        .array(
          z.object({
            dayOffset: z.number().int(),
            subject: z.string(),
            body: z.string().describe("Plain text email under 120 words, agency voice, ends with one ask, sign-off placeholder [Sender name]"),
          }),
        )
        .describe("3-step email sequence: day 0, day 3, day 7"),
    }),
  ),
});

const RESEARCH_SYSTEM = `You research B2B companies for an agency's outbound team.
Find recent, dated, sourced facts that signal a buying need: funding (amount, date, investors), headcount and growth, office countries and new markets, hiring by country, leadership changes, tech stack, news from the last 6 months.
Open the pages you take facts from. Write plain notes: one fact per line, each with its date and source URL. Mark anything you could not verify as UNVERIFIED. Do not speculate about products to sell.`;

const ANALYSIS_SYSTEM = `You are the analysis brain of an agency's outreach platform. The agency resells partner products (catalog below) and sends outbound email.
Score every catalog product that plausibly fits, using these weights: trigger ${WEIGHTS.trigger}, ICP ${WEIGHTS.icp}, buyer ${WEIGHTS.buyer}, no blocker ${WEIGHTS.blocker}. Commission is not a factor.
Rules:
- The agency can pitch several products to the same account at once, each to a different buyer (e.g. an HR/EOR offer to the CHRO, a phone system to the VP of Sales). Return every catalog product that plausibly fits (up to 6), best first, each with the personas who buy THAT product and a sequence written for those personas. Use exact catalog product names.
- Within a conflict group, prefer the partner whose best-fit account matches; explain why it beats its group rivals.
- triggerConfirmed is true only when a sourced signal backs it.
- Emails: agency voice (not the partner's), under 120 words, one sourced "why now" fact, one clear ask, no claims beyond the research or catalog, no links.
- Products marked OWN offer are the agency's own services (e.g. Global EOR Services, its own employer-of-record offer). Pitch them in the agency's first person ("we"), never as a partner, and never pitch a partner EOR alongside them.
- If nothing fits above 50 total, return the best candidates anyway with honest low scores.`;

async function research(name: string, domain: string | null, context: string | null) {
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    {
      role: "user",
      content: `Company: ${name}${domain ? ` (${domain})` : ""}\n${context ? `Rep's context: ${context}\n` : ""}Research this company now.`,
    },
  ];
  // Server tools can return pause_turn; continue until the turn ends (bounded).
  for (let i = 0; i < 4; i++) {
    const msg = await client.beta.messages
      .stream({
        model: MODEL,
        max_tokens: 32000,
        system: RESEARCH_SYSTEM,
        output_config: { effort: "medium" },
        tools: [
          { type: "web_search_20260318", name: "web_search", max_uses: 8 },
          { type: "web_fetch_20260318", name: "web_fetch", max_uses: 6 },
        ],
        messages,
        ...FALLBACK,
      })
      .finalMessage();
    if (msg.stop_reason === "refusal") throw new Error("The model declined the research request.");
    messages.push({ role: "assistant", content: msg.content });
    if (msg.stop_reason !== "pause_turn") {
      return msg.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
    }
  }
  throw new Error("Research did not finish.");
}

export async function runAnalysis(analysisId: string) {
  const analysis = await db.analysis.findUniqueOrThrow({ where: { id: analysisId }, include: { account: true } });
  const { account } = analysis;
  try {
    await log("analysis", `Researching ${account.name}`, account.id);
    const notes = await research(account.name, account.domain, account.context);
    await db.analysis.update({ where: { id: analysisId }, data: { research: notes } });

    const { products, text: catalog } = await activeCatalogText();
    const parsed = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      output_config: { effort: "high", format: betaZodOutputFormat(AnalysisSchema) },
      system: `${ANALYSIS_SYSTEM}\n\nCatalog:\n${catalog}`,
      messages: [
        {
          role: "user",
          content: `Account: ${account.name}${account.domain ? ` (${account.domain})` : ""}\nRep's context: ${account.context || "none"}\n\nResearch notes:\n${notes}`,
        },
      ],
      ...FALLBACK,
    });
    if (parsed.stop_reason === "refusal") throw new Error("The model declined the analysis request.");
    const out = parsed.parsed_output;
    if (!out) throw new Error("Analysis output could not be parsed.");

    const byName = new Map(products.map((p) => [p.name.toLowerCase(), p]));
    const candidates = out.candidates
      .map((c) => ({ ...c, product: byName.get(c.productName.toLowerCase()) }))
      .filter((c): c is typeof c & { product: NonNullable<typeof c.product> } => Boolean(c.product))
      .map((c) => ({ ...c, conflictGroup: c.product.conflictGroup }));
    const ranked = rankOptions(candidates, 0, MAX_OPTIONS);

    if (!account.domain && out.domain) {
      await db.account.update({ where: { id: account.id }, data: { domain: out.domain } });
    }
    await db.$transaction([
      db.option.deleteMany({ where: { analysisId } }),
      ...ranked.map((c, i) =>
        db.option.create({
          data: {
            analysisId,
            productId: c.product.id,
            rank: i + 1,
            scoreTotal: c.total,
            scoreTrigger: c.trigger,
            scoreIcp: c.icp,
            scoreBuyer: c.buyer,
            scoreBlocker: c.blocker,
            triggerConfirmed: c.triggerConfirmed,
            rationale: c.rationale,
            personas: c.personas,
            steps: c.steps,
          },
        }),
      ),
      db.analysis.update({ where: { id: analysisId }, data: { status: "done", summary: out.summary, signals: out.signals } }),
    ]);

    const domain = account.domain || out.domain;
    if (domain && apolloConfigured() && ranked.length) {
      await findBuyers(account.id, domain, analysisId);
    }
    await log("analysis", `Analysis ready for ${account.name}: ${ranked.length} options`, account.id);
  } catch (e) {
    await db.analysis.update({ where: { id: analysisId }, data: { status: "failed", error: (e as Error).message } });
    await log("analysis", `Analysis failed for ${account.name}: ${(e as Error).message}`, account.id);
  }
}

const MAX_OPTIONS = 4;
const PER_OPTION = 4;

/**
 * Free Apollo search per product option, using that product's buyer personas, so each
 * product's sequence goes to its own buyer. With auto look-ups on, reveals emails for the
 * best match of each option, capped per account (Apollo credits).
 */
export async function findBuyers(accountId: string, domain: string, analysisId: string) {
  const options = await db.option.findMany({ where: { analysisId }, orderBy: { rank: "asc" }, include: { product: true } });
  for (const o of options) {
    try {
      const people = await searchPeople(domain, o.personas, PER_OPTION);
      const ids: string[] = [];
      for (const p of people) {
        const data = {
          firstName: p.first_name ?? "",
          lastName: p.last_name ?? p.last_name_obfuscated ?? null,
          title: p.title ?? null,
          linkedin: p.linkedin_url ?? null,
        };
        const hasEmail = Boolean(p.email && p.email_status === "verified");
        const c = await db.contact.upsert({
          where: { accountId_apolloId: { accountId, apolloId: p.id } },
          update: { ...data, ...(hasEmail ? { email: p.email, emailStatus: p.email_status, needsEnrichment: false } : {}) },
          create: { accountId, apolloId: p.id, ...data, email: p.email ?? null, emailStatus: p.email_status ?? null, needsEnrichment: !hasEmail },
        });
        ids.push(c.id);
      }
      await db.option.update({ where: { id: o.id }, data: { contactIds: ids } });
      await log("apollo", `${o.product.name}: found ${people.length} buyer(s) (${o.personas.join(", ")})`, accountId);
    } catch (e) {
      await log("apollo", `People search failed for ${o.product.name}: ${(e as Error).message}`, accountId);
    }
  }

  if ((await getSetting("auto_enrich", "off")) !== "on") return;
  const cap = Number(await getSetting("auto_enrich_max", "6")) || 0;
  const fresh = await db.option.findMany({ where: { analysisId }, orderBy: { rank: "asc" } });
  const pick: string[] = [];
  // Round-robin: first the top buyer of every product, then the second, until the cap.
  for (let i = 0; i < PER_OPTION && pick.length < cap; i++) {
    for (const o of fresh) {
      const id = o.contactIds[i];
      if (id && !pick.includes(id) && pick.length < cap) pick.push(id);
    }
  }
  const needs = await db.contact.findMany({ where: { id: { in: pick }, needsEnrichment: true }, select: { id: true } });
  if (!needs.length) return;
  const { enrichContacts } = await import("./approvals");
  const r = await enrichContacts(needs.map((c) => c.id));
  await log("apollo", `Auto look-up: ${r.found} of ${r.tried} emails found (about ${r.tried} Apollo credits)`, accountId);
}
