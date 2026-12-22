import fs from "node:fs";
import path from "node:path";
import { db } from "./db";

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export async function seedCatalog(csvPath = path.join(process.cwd(), "prisma/data/product-catalog.csv")) {
  const rows = parseCsv(fs.readFileSync(csvPath, "utf8"));
  const [, ...data] = rows;
  let n = 0;
  for (const r of data) {
    if (!r[0]) continue;
    const [name, category, conflictGroup, solves, bestFit, buyers, triggers, status] = r;
    const fields = { category, conflictGroup, solves, bestFit, buyers, triggers, active: status === "Active", own: category.includes("own offer") };
    await db.product.upsert({ where: { name }, update: fields, create: { name, ...fields } });
    n++;
  }
  return n;
}

export async function activeCatalogText() {
  const products = await db.product.findMany({ where: { active: true }, orderBy: [{ conflictGroup: "asc" }, { name: "asc" }] });
  return {
    products,
    text: products
      .map((p) => `- ${p.name}${p.own ? " (agency's OWN offer)" : ""} | group: ${p.conflictGroup} | solves: ${p.solves} | best fit: ${p.bestFit} | buyers: ${p.buyers} | triggers: ${p.triggers}`)
      .join("\n"),
  };
}
