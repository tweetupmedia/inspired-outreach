import { revalidatePath } from "next/cache";
import { db, getSetting, setSetting } from "@/lib/db";
import { markDomainActive, startWarmup } from "@/lib/approvals";
import { ensureProductInfrastructure, productStem } from "@/lib/infra";

async function domainBought(form: FormData) {
  "use server";
  await markDomainActive(String(form.get("id")));
  revalidatePath("/infrastructure");
}
async function warmupStarted(form: FormData) {
  "use server";
  await startWarmup(String(form.get("id")), {
    host: String(form.get("host") || ""),
    port: Number(form.get("port") || 0),
    user: String(form.get("user") || ""),
    passEnv: String(form.get("passEnv") || ""),
  });
  revalidatePath("/infrastructure");
}
async function saveStem(form: FormData) {
  "use server";
  await db.product.update({ where: { id: String(form.get("productId")) }, data: { domainStem: String(form.get("stem") || "").trim() || null } });
  revalidatePath("/infrastructure");
}
async function propose(form: FormData) {
  "use server";
  await ensureProductInfrastructure(String(form.get("productId")));
  revalidatePath("/infrastructure");
}
async function saveOutreachSettings(form: FormData) {
  "use server";
  await setSetting("sender_names", String(form.get("senders") || ""));
  await setSetting("auto_enrich", form.get("auto") === "on" ? "on" : "off");
  await setSetting("auto_enrich_max", String(Math.max(0, Number(form.get("max") || 0))));
  revalidatePath("/infrastructure");
}
async function toggleSending(form: FormData) {
  "use server";
  await setSetting("sending_switch", form.get("on") === "1" ? "on" : "off");
  revalidatePath("/infrastructure");
}

const STATUS_COLOR: Record<string, string> = {
  proposed: "bg-neutral-700", purchase_requested: "bg-amber-600", active: "bg-green-700", retired: "bg-neutral-800",
  pending: "bg-neutral-700", warming: "bg-amber-600", ready: "bg-green-700", paused: "bg-red-800",
};

export default async function Infrastructure() {
  const products = await db.product.findMany({ where: { active: true }, orderBy: [{ own: "desc" }, { name: "asc" }] });
  const domains = await db.sendingDomain.findMany({ include: { mailboxes: { orderBy: { address: "asc" } } }, orderBy: { domain: "asc" } });
  const envOn = process.env.SENDING_ENABLED === "true";
  const switchOn = (await getSetting("sending_switch", "off")) === "on";
  const senders = await getSetting("sender_names", "");
  const autoOn = (await getSetting("auto_enrich", "off")) === "on";
  const autoMax = await getSetting("auto_enrich_max", "6");

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Domains & mailboxes</h1>
      <form action={toggleSending} className="card flex items-center justify-between">
        <div>
          <div className="font-medium">Live sending is {envOn && switchOn ? "ON" : "OFF"}</div>
          <div className="text-sm text-neutral-400">
            Emails only go out when the server has SENDING_ENABLED=true {envOn ? "(set)" : "(not set)"} and this switch is on. Otherwise every send is a dry run you can read under Sequences.
          </div>
        </div>
        <input type="hidden" name="on" value={switchOn ? "0" : "1"} />
        <button className="btn">{switchOn ? "Turn off" : "Turn on"}</button>
      </form>

      <form action={saveOutreachSettings} className="card space-y-3">
        <div className="label">Senders and email look-ups</div>
        <label className="block text-sm">Sender first names used on every product&apos;s domains (comma separated, e.g. sagar, priya, rahul)
          <input name="senders" defaultValue={senders} placeholder="anna, mark, sofia" className="input mt-1" />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="auto" defaultChecked={autoOn} /> Look up buyer emails in Apollo automatically when an account is analysed, up to
          <input name="max" type="number" defaultValue={autoMax} className="input w-16" /> people (about 1 Apollo credit each) per account
        </label>
        <button className="btn-ghost">Save</button>
      </form>

      <p className="text-sm text-neutral-400">Each product sends only from its own set of 3 lookalike domains with 3 mailboxes each (e.g. sagar@getaircall.com for Aircall, sagar@getglobaleor.com for Global EOR Services). Approving a plan proposes them automatically; you can also start here. Nothing is bought until you approve it.</p>

      {products.map((p) => (
        <div key={p.id} className="card space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-lg font-semibold">{p.name} <span className="text-sm font-normal text-neutral-500">get{productStem(p)}.com, try{productStem(p)}.com, ...</span></div>
            <div className="flex gap-2">
              <form action={saveStem} className="flex gap-2">
                <input type="hidden" name="productId" value={p.id} />
                <input name="stem" defaultValue={p.domainStem ?? ""} placeholder={`Domain word (${productStem(p)})`} className="input w-48" />
                <button className="btn-ghost">Save</button>
              </form>
              {!domains.some((d) => d.productId === p.id && d.status !== "retired") && (
                <form action={propose}><input type="hidden" name="productId" value={p.id} /><button className="btn-ghost">Propose domains</button></form>
              )}
            </div>
          </div>
          {domains.filter((d) => d.productId === p.id).map((d) => (
            <div key={d.id} className="rounded-lg border border-neutral-800 p-3">
              <div className="flex items-center justify-between">
                <div className="font-medium">{d.domain} <span className={`pill ${STATUS_COLOR[d.status]}`}>{d.status.replace("_", " ")}</span></div>
                {d.status === "purchase_requested" && (
                  <form action={domainBought}><input type="hidden" name="id" value={d.id} /><button className="btn-ghost">Mark bought, DNS set</button></form>
                )}
              </div>
              {d.mailboxes.map((m) => (
                <div key={m.id} className="mt-2 flex items-center justify-between text-sm">
                  <div>
                    {m.address} <span className={`pill ${STATUS_COLOR[m.status]}`}>{m.status}</span>
                    {m.warmupStartedAt && <span className="ml-2 text-neutral-500">warm-up since {m.warmupStartedAt.toISOString().slice(0, 10)}, {m.warmupDays} days</span>}
                  </div>
                  {m.status === "pending" && (
                    <form action={warmupStarted} className="flex gap-1">
                      <input type="hidden" name="id" value={m.id} />
                      <input name="host" placeholder="SMTP host" className="input w-32" />
                      <input name="port" placeholder="587" className="input w-16" />
                      <input name="user" placeholder="SMTP user" className="input w-36" />
                      <input name="passEnv" placeholder="Password env var" className="input w-36" />
                      <button className="btn-ghost">Start warm-up</button>
                    </form>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
