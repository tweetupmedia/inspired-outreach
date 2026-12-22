# Inspired Outreach

Outreach platform for the agency's own team. A rep types a company name; the platform researches it, scores the 69 active partner products, proposes the best outreach options with buyers and a drafted email sequence, and the rep approves one. From there sending infrastructure and sequences run on their own. Anything that spends money or sends real email waits for a person in **Approvals**.

## Flow

1. **Accounts → Analyze.** Claude (`claude-opus-5-5`) researches the company with web search and fetch, then scores the catalog: trigger 45, ICP 30, buyer 15, no blocker 10. Commission is not scored.
2. **Options.** At most one product per conflict group. Products with a confirmed (sourced) trigger rank above unconfirmed ones. Top 3 shown, each with score breakdown, rationale, target titles and a 3-step sequence.
3. **Buyers.** Apollo people search (free) for the target titles at the company's domain.
4. **Plan approval.** The rep edits the emails, picks contacts and approves. This queues:
   - a **launch** approval for the sequence,
   - an **email look-up** approval for contacts without a verified email (Apollo credits),
   - **domain purchase** approvals if the product's conflict group has fewer than 3 sending domains.
5. **Infrastructure (per conflict group).** 3 lookalike domains (e.g. `gethireglobal.com`) × 3 mailboxes. After a domain is bought and DNS is set, mailboxes are proposed (approval). A mailbox warms up for 21 days, then its cold-send cap ramps from 10 to 40 a day over 10 days. Bounce > 3% or spam > 0.3% sends it back to warm-up.
6. **Sequencer** (`/api/cron/tick`, every 15 minutes). Sends due steps on weekdays from the group's ready mailboxes, sticky sender per contact, within daily caps, with an unsubscribe line and `List-Unsubscribe` header. Campaigns wait until the group has warm mailboxes.
7. **Agent panel** (right). Ask about any account or what's waiting; read-only.

## Safety switches

- `SENDING_ENABLED=true` in the environment **and** the switch on Domains & mailboxes must both be on for real email. Otherwise every send is recorded as a dry run you can read under Sequences.
- Domain and mailbox purchases are approved in the app, then carried out at the registrar / Google Workspace; the operator marks them done ("Mark bought, DNS set", "Start warm-up").
- Mailbox SMTP passwords live in environment variables; the database stores only the variable's name.

## Run locally

```bash
cp .env.example .env    # fill in DATABASE_URL, ANTHROPIC_API_KEY, APOLLO_API_KEY
npm install
npm run db:push && npm run seed
npm run dev
npx tsx scripts/e2e-dry-run.ts   # end-to-end check without external APIs (uses the DB)
```

## Deploy on Vercel

1. Import the repo, add a Postgres database from the Marketplace (sets `DATABASE_URL`).
2. Add `ANTHROPIC_API_KEY`, `APOLLO_API_KEY`, `APP_PASSWORD`, `CRON_SECRET`.
3. After the first deploy: `npx prisma db push && npm run seed` against the production database.
4. The cron in `vercel.json` runs every 15 minutes, which needs a Pro plan (Hobby allows once a day).

## Not built yet

- Automatic domain and mailbox purchase through a registrar / Google Workspace API (today: approve in the app, buy, then mark done).
- Warm-up network integration (connect each mailbox to a warm-up tool such as Instantly or Smartlead; the app tracks the schedule and health gate). Bounce and spam rates are entered manually until that integration exists.
- Reply detection (IMAP) to stop sequences on reply; until then mark replies by hand.
- Loading the funding-digest sheet automatically as new accounts.

## Product focus (2026-12-22)

The agent researches and pitches only products that are switched on. Right now that is Global EOR Services (our own employer-of-record offer), Aircall, Salesforce For Small Business and ClickUp. The other partners stay in the catalog, switched off; turn any back on from the Products page. Re-running `npm run seed` resets the on/off state to the CSV's Status column (`Active` = on).

Run the end-to-end test against an empty database (it creates its own test records), for example `DATABASE_URL=.../outreach_e2e npx tsx scripts/e2e-dry-run.ts` after `prisma db push` and `npm run seed` on that database.

## Several products per account, one sending setup per product (2026-12-22)

- One account can run several products at once, each to its own buyer: for example Global EOR Services to the CHRO and Aircall to the VP of Sales. The analysis returns up to 4 product options; each option searches Apollo (free) with that product's buyer titles and ticks those people on its plan. Approve as many plans as fit. A person already in a running sequence is never enrolled in a second one.
- Sending domains and mailboxes belong to one product, not to a group: Aircall sends only from getaircall.com, tryaircall.com, useaircall.com; Global EOR Services only from getglobaleor.com and so on. Set each product's domain word and the sender first names (e.g. sagar) on the Domains & mailboxes page. Many partner programs restrict domains containing their brand, so check each program's terms before approving a purchase.
- Optional automatic email look-ups: on the Domains & mailboxes page, switch on "Look up buyer emails in Apollo automatically" with a per-account cap (default 6). It reveals the top buyer of each product first. On by default (chosen 2026-12-22, cap 6 per account); while off, look-ups wait in Approvals.
- `scripts/buyers-check.ts` tests the buyer search and the look-up cap against a stubbed Apollo (no credits).
