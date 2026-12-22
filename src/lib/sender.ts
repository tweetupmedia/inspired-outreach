import nodemailer from "nodemailer";
import type { Mailbox } from "@prisma/client";

export type SendResult = { mode: "dry_run" | "sent" | "failed"; error?: string };

export async function sendEmail(
  mailbox: Mailbox,
  to: string,
  subject: string,
  body: string,
  live: boolean,
): Promise<SendResult> {
  if (!live) return { mode: "dry_run" };
  const pass = mailbox.smtpPassEnv ? process.env[mailbox.smtpPassEnv] : undefined;
  if (!mailbox.smtpHost || !mailbox.smtpUser || !pass) {
    return { mode: "failed", error: "Mailbox has no SMTP settings or its password env var is not set" };
  }
  try {
    const t = nodemailer.createTransport({
      host: mailbox.smtpHost,
      port: mailbox.smtpPort ?? 587,
      secure: (mailbox.smtpPort ?? 587) === 465,
      auth: { user: mailbox.smtpUser, pass },
    });
    await t.sendMail({
      from: `${mailbox.senderName} <${mailbox.address}>`,
      to,
      subject,
      text: `${body}\n\n--\nIf this isn't relevant, reply "unsubscribe" and you won't hear from us again.`,
      headers: { "List-Unsubscribe": `<mailto:${mailbox.address}?subject=unsubscribe>` },
    });
    return { mode: "sent" };
  } catch (e) {
    return { mode: "failed", error: (e as Error).message };
  }
}
