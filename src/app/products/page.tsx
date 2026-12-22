import { db } from "@/lib/db";
import { toggleProduct } from "./actions";

export default async function Products() {
  const products = await db.product.findMany({ orderBy: [{ active: "desc" }, { own: "desc" }, { conflictGroup: "asc" }, { name: "asc" }] });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Products</h1>
      <p className="text-sm text-neutral-400">{products.filter((p) => p.active).length} of {products.length} products are on. The agent only researches and pitches products that are on, and only one per conflict group.</p>
      <div className="card p-0">
        <table className="w-full text-sm">
          <thead className="text-left text-neutral-500"><tr><th className="p-3">Product</th><th>Conflict group</th><th>Best fit</th><th>Buyers</th><th>Triggers</th><th className="p-3">On</th></tr></thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id} className={`border-t border-neutral-800 align-top ${p.active ? "" : "opacity-40"}`}>
                <td className="p-3 font-medium">{p.name}{p.own && <span className="ml-2 rounded bg-emerald-900 px-1.5 py-0.5 text-xs text-emerald-300">Our offer</span>}</td><td>{p.conflictGroup}</td><td>{p.bestFit}</td><td>{p.buyers}</td><td>{p.triggers}</td>
                <td className="p-3"><form action={toggleProduct}><input type="hidden" name="id" value={p.id} /><button className="rounded border border-neutral-700 px-2 py-1 text-xs">{p.active ? "Switch off" : "Switch on"}</button></form></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
