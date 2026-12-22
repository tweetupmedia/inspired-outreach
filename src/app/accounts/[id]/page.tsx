import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { WEIGHTS } from "@/lib/scoring";
import AutoRefresh from "@/components/AutoRefresh";
import { approveOption, reanalyze } from "../actions";
import { busyContactIds } from "@/lib/approvals";

type Signal = { label: string; detail: string; date: string; sourceUrl: string };
type Step = { dayOffset: number; subject: string; body: string };

export default async function AccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const account = await db.account.findUnique({
    where: { id },
    include: {
      analyses: { orderBy: { createdAt: "desc" }, take: 1, include: { options: { orderBy: { rank: "asc" }, include: { product: true } } } },
      contacts: { orderBy: { createdAt: "asc" } },
      plans: { orderBy: { createdAt: "desc" }, include: { option: { include: { product: true } }, campaign: true } },
    },
  });
  if (!account) notFound();
  const an = account.analyses[0];
  const signals = (an?.signals as Signal[] | null) ?? [];
  const busy = await busyContactIds(account.contacts.map((c) => c.id));
  const planned = new Set(account.plans.filter((p) => p.status === "approved").map((p) => p.optionId));

  return (
    <div className="space-y-6">
      {an?.status === "running" && <AutoRefresh />}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold">{account.name}</h1>
          <div className="text-sm text-neutral-500">{account.domain} {account.context && `· ${account.context}`}</div>
        </div>
        <form action={reanalyze.bind(null, account.id)}><button className="btn-ghost">Re-analyze</button></form>
      </div>

      {an?.status === "running" && <div className="card">Researching and scoring the catalog. This takes one to three minutes.</div>}
      {an?.status === "failed" && <div className="card border-red-800">Analysis failed: {an.error}</div>}

      {an?.summary && <div className="card text-lg">{an.summary}</div>}

      {signals.length > 0 && (
        <div className="card">
          <div className="label mb-2">Why now</div>
          <ul className="space-y-1.5 text-sm">
            {signals.map((s, i) => (
              <li key={i}>
                <span className="font-medium">{s.label}:</span> {s.detail} {s.date && <span className="text-neutral-500">({s.date})</span>}{" "}
                {s.sourceUrl ? <a href={s.sourceUrl} target="_blank" className="text-sky-400 hover:underline">source</a> : <span className="text-amber-400">unverified</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {account.plans.length > 0 && (
        <div className="card">
          <div className="label mb-2">Plans</div>
          {account.plans.map((p) => (
            <div key={p.id} className="text-sm">{p.option.product.name}: {p.status}{p.campaign ? `, sequence ${p.campaign.status.replaceAll("_", " ")}` : ", waiting for launch approval"}</div>
          ))}
        </div>
      )}

      {an && an.options.length > 1 && (
        <div className="text-sm text-neutral-400">Each product below goes to its own buyers from its own sending domains. Approve as many as fit; one person never gets two sequences at once.</div>
      )}

      {an?.options.map((o) => {
        const steps = o.steps as Step[];
        const matched = new Set(o.contactIds);
        const ordered = [...account.contacts].sort((a, b) => Number(matched.has(b.id)) - Number(matched.has(a.id)));
        return (
          <form key={o.id} action={approveOption} className="card space-y-4">
            <input type="hidden" name="optionId" value={o.id} />
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="label">Option {o.rank} · {o.product.conflictGroup}{planned.has(o.id) && " · plan approved"}</div>
                <div className="text-xl font-semibold">{o.product.name} <span className="text-neutral-400">{o.scoreTotal}/100</span></div>
                {!o.triggerConfirmed && <div className="text-sm text-amber-400">Trigger not confirmed by a source</div>}
              </div>
              <div className="grid grid-cols-4 gap-2 text-center text-xs">
                {[["Trigger", o.scoreTrigger, WEIGHTS.trigger], ["ICP", o.scoreIcp, WEIGHTS.icp], ["Buyer", o.scoreBuyer, WEIGHTS.buyer], ["No blocker", o.scoreBlocker, WEIGHTS.blocker]].map(([l, v, m]) => (
                  <div key={String(l)} className="rounded-md bg-neutral-900 px-2 py-1"><div className="text-neutral-500">{l}</div><div className="font-medium">{v}/{m}</div></div>
                ))}
              </div>
            </div>
            <p className="text-sm text-neutral-300">{o.rationale}</p>
            <div className="text-sm text-neutral-400">Target: {o.personas.join(", ")}</div>

            <div className="space-y-3">
              <div className="label">Sequence (edit before approving)</div>
              {steps.map((s, i) => (
                <div key={i} className="grid grid-cols-[80px_1fr] gap-2">
                  <input name={`day_${i}`} type="number" defaultValue={s.dayOffset} className="input" title="Day" />
                  <input name={`subject_${i}`} defaultValue={s.subject} className="input" />
                  <div />
                  <textarea name={`body_${i}`} defaultValue={s.body} rows={6} className="input" />
                </div>
              ))}
            </div>

            <div>
              <div className="label mb-2">Contacts (buyers for {o.product.name} are ticked)</div>
              {account.contacts.length === 0 && <div className="text-sm text-neutral-500">No contacts found yet (needs APOLLO_API_KEY).</div>}
              <div className="grid grid-cols-2 gap-1 text-sm">
                {ordered.map((c) => (
                  <label key={c.id} className={`flex items-center gap-2 ${matched.has(c.id) ? "" : "opacity-60"}`}>
                    <input type="checkbox" name="contactIds" value={c.id} defaultChecked={matched.has(c.id) && !c.optedOut && !busy.has(c.id)} disabled={c.optedOut || busy.has(c.id)} />
                    <span>{c.firstName} {c.lastName}, <span className="text-neutral-400">{c.title}</span></span>
                    {busy.has(c.id) ? <span className="pill bg-amber-700">in a sequence</span> : c.email ? <span className="pill bg-green-800">email found</span> : c.needsEnrichment ? <span className="pill bg-neutral-700">needs email</span> : <span className="pill bg-red-900">no email</span>}
                  </label>
                ))}
              </div>
            </div>
            <button className="btn" disabled={!account.contacts.length || planned.has(o.id)}>{planned.has(o.id) ? "Plan approved" : `Approve ${o.product.name} plan`}</button>
            <p className="text-xs text-neutral-500">Approving queues the launch, any email look-ups and any missing domains in Approvals. Nothing is bought or sent until each item there is approved.</p>
          </form>
        );
      })}

      {an?.research && (
        <details className="card text-sm">
          <summary className="cursor-pointer label">Research notes</summary>
          <pre className="mt-3 whitespace-pre-wrap text-neutral-300">{an.research}</pre>
        </details>
      )}
    </div>
  );
}
