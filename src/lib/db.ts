import { PrismaClient } from "@prisma/client";

const g = globalThis as unknown as { prisma?: PrismaClient };
export const db = g.prisma ?? new PrismaClient();
if (process.env.NODE_ENV !== "production") g.prisma = db;

export async function log(kind: string, message: string, refId?: string) {
  await db.activity.create({ data: { kind, message, refId } });
}

export async function getSetting(key: string, fallback = ""): Promise<string> {
  const s = await db.setting.findUnique({ where: { key } });
  return s?.value ?? fallback;
}

export async function setSetting(key: string, value: string) {
  await db.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
}

/** Real email goes out only when SENDING_ENABLED=true in the environment AND the in-app switch is on. */
export async function sendingEnabled(): Promise<boolean> {
  if (process.env.SENDING_ENABLED !== "true") return false;
  return (await getSetting("sending_switch", "off")) === "on";
}
