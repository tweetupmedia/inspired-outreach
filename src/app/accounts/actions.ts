"use server";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { runAnalysis } from "@/lib/analyze";
import { approvePlan } from "@/lib/approvals";
import { currentUser } from "@/lib/user";

export async function analyzeCompany(form: FormData) {
  const name = String(form.get("name") ?? "").trim();
  if (!name) return;
  const domain = String(form.get("domain") ?? "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "") || null;
  const context = String(form.get("context") ?? "").trim() || null;
  const account = await db.account.create({ data: { name, domain, context } });
  const analysis = await db.analysis.create({ data: { accountId: account.id } });
  after(() => runAnalysis(analysis.id));
  redirect(`/accounts/${account.id}`);
}

export async function reanalyze(accountId: string) {
  const analysis = await db.analysis.create({ data: { accountId } });
  after(() => runAnalysis(analysis.id));
  revalidatePath(`/accounts/${accountId}`);
}

/** The rep picks an option, edits the emails, picks contacts, and approves. */
export async function approveOption(form: FormData) {
  const optionId = String(form.get("optionId"));
  const option = await db.option.findUniqueOrThrow({ where: { id: optionId }, include: { analysis: true } });
  const stepCount = (option.steps as unknown[]).length;
  const steps = Array.from({ length: stepCount }, (_, i) => ({
    dayOffset: Number(form.get(`day_${i}`) ?? 0),
    subject: String(form.get(`subject_${i}`) ?? ""),
    body: String(form.get(`body_${i}`) ?? ""),
  }));
  const contactIds = form.getAll("contactIds").map(String);
  if (!contactIds.length) throw new Error("Pick at least one contact.");
  const plan = await db.plan.create({
    data: { accountId: option.analysis.accountId, optionId, steps, contactIds },
  });
  await approvePlan(plan.id, await currentUser());
  redirect(`/accounts/${option.analysis.accountId}`);
}
