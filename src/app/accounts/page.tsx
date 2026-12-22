import Link from "next/link";
import { db } from "@/lib/db";
import { analyzeCompany } from "./actions";

export default async function Accounts() {
  const accounts = await db.account.findMany({
    orderBy: { createdAt: "desc" },
    include: { analyses: { orderBy: { createdAt: "desc" }, take: 1, include: { options: { orderBy: { rank: "asc" }, take: 1, include: { product: true } } } } },
  });
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Accounts</h1>
      <form action={analyzeCompany} className="card grid grid-cols-2 gap-3">
        <div className="col-span-2 label">Analyze a company</div>
        <input name="name" required placeholder="Company name, e.g. Acme Robotics" className="input" />
        <input name="domain" placeholder="Domain (optional), e.g. acmerobotics.com" className="input" />
        <textarea name="context" rows={2} placeholder="Context (optional): who to target, what you know" className="input col-span-2" />
        <div className="col-span-2"><button className="btn">Analyze</button></div>
      </form>
      <div className="card p-0">
        <table className="w-full text-sm">
          <thead className="text-left text-neutral-500">
            <tr><th className="p-3">Account</th><th>Status</th><th>Top option</th><th>Score</th></tr>
          </thead>
          <tbody>
            {accounts.map((a) => {
              const an = a.analyses[0];
              const top = an?.options[0];
              return (
                <tr key={a.id} className="border-t border-neutral-800">
                  <td className="p-3"><Link href={`/accounts/${a.id}`} className="font-medium hover:underline">{a.name}</Link> <span className="text-neutral-500">{a.domain}</span></td>
                  <td>{an?.status ?? "none"}</td>
                  <td>{top?.product.name ?? "-"}</td>
                  <td>{top?.scoreTotal ?? "-"}</td>
                </tr>
              );
            })}
            {!accounts.length && <tr><td className="p-3 text-neutral-500" colSpan={4}>No accounts yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
