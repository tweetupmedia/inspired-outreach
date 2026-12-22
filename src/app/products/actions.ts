"use server";
import { revalidatePath } from "next/cache";
import { db, log } from "@/lib/db";

export async function toggleProduct(formData: FormData) {
  const id = String(formData.get("id"));
  const p = await db.product.findUniqueOrThrow({ where: { id } });
  await db.product.update({ where: { id }, data: { active: !p.active } });
  await log("catalog", `${p.name} switched ${p.active ? "off" : "on"}`);
  revalidatePath("/products");
}
