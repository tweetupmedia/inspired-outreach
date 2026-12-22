import { db, log, sendingEnabled } from "./db";
import { effectiveCap, progressWarmup } from "./infra";
import { sendEmail } from "./sender";

type Step = { dayOffset: number; subject: string; body: string };

function personalise(text: string, c: { firstName: string }, senderName: string) {
  return text.replace(/\[Sender name\]/g, senderName).replace(/\{\{first_name\}\}/g, c.firstName);
}

function isWeekday(d: Date) {
  const day = d.getUTCDay();
  return day !== 0 && day !== 6;
}

/** One scheduler pass: warm-up, campaign readiness, and due emails. Safe to run every 15 minutes. */
export async function tick(now = new Date()) {
  await progressWarmup(now);
  const live = await sendingEnabled();
  const today = now.toISOString().slice(0, 10);
  let sent = 0, dry = 0, failed = 0;

  const campaigns = await db.campaign.findMany({
    where: { status: { in: ["waiting_for_mailboxes", "active"] } },
    include: { plan: true },
  });

  for (const camp of campaigns) {
    const mailboxes = await db.mailbox.findMany({
      where: { status: "ready", domain: { productId: camp.productId, status: "active" } },
      orderBy: { address: "asc" },
    });
    if (!mailboxes.length) {
      if (camp.status !== "waiting_for_mailboxes")
        await db.campaign.update({ where: { id: camp.id }, data: { status: "waiting_for_mailboxes" } });
      continue;
    }
    if (camp.status !== "active") {
      await db.campaign.update({ where: { id: camp.id }, data: { status: "active" } });
      await log("campaign", `Campaign ${camp.id} is sending from ${mailboxes.length} warm mailboxes`, camp.id);
    }
    if (!isWeekday(now)) continue;

    const steps = camp.plan.steps as Step[];
    const due = await db.enrollment.findMany({
      where: { campaignId: camp.id, status: "active", nextSendAt: { lte: now } },
      include: { contact: true },
    });
    for (const en of due) {
      if (en.contact.optedOut || !en.contact.email) {
        await db.enrollment.update({ where: { id: en.id }, data: { status: "opted_out" } });
        continue;
      }
      // Sticky sender per contact; otherwise the least-used ready mailbox.
      let mb = mailboxes.find((m) => m.id === en.mailboxId);
      if (!mb) {
        mb = [...mailboxes].sort((a, b) => (a.sentTodayDate === today ? a.sentToday : 0) - (b.sentTodayDate === today ? b.sentToday : 0))[0];
      }
      const usedToday = mb.sentTodayDate === today ? mb.sentToday : 0;
      if (usedToday >= effectiveCap(mb, now)) continue;

      const step = steps[en.nextStep];
      if (!step) {
        await db.enrollment.update({ where: { id: en.id }, data: { status: "done" } });
        continue;
      }
      const subject = personalise(en.nextStep === 0 ? step.subject : `Re: ${steps[0].subject}`, en.contact, mb.senderName);
      const body = personalise(step.body, en.contact, mb.senderName);
      const r = await sendEmail(mb, en.contact.email, subject, body, live);
      await db.outboundMessage.create({
        data: { enrollmentId: en.id, stepIndex: en.nextStep, fromAddress: mb.address, toAddress: en.contact.email, subject, body, mode: r.mode, error: r.error },
      });
      if (r.mode === "failed") { failed++; continue; }
      if (r.mode === "sent") sent++;
      else dry++;
      mb.sentToday = usedToday + 1;
      mb.sentTodayDate = today;
      await db.mailbox.update({ where: { id: mb.id }, data: { sentToday: mb.sentToday, sentTodayDate: today } });
      const next = steps[en.nextStep + 1];
      await db.enrollment.update({
        where: { id: en.id },
        data: {
          mailboxId: mb.id,
          nextStep: en.nextStep + 1,
          nextSendAt: next ? new Date(now.getTime() + (next.dayOffset - step.dayOffset) * 86_400_000) : null,
          status: next ? "active" : "done",
        },
      });
    }
  }
  if (sent + dry + failed) await log("sequencer", `Tick: ${sent} sent, ${dry} dry-run, ${failed} failed`);
  return { sent, dry, failed, live };
}
