// Product-fit weights agreed with the agency. Commission is deliberately not scored.
export const WEIGHTS = { trigger: 45, icp: 30, buyer: 15, blocker: 10 } as const;

export type Scored = {
  productName: string;
  conflictGroup: string;
  trigger: number;
  icp: number;
  buyer: number;
  blocker: number;
  triggerConfirmed: boolean;
};

export function clamp(n: number, max: number) {
  return Math.max(0, Math.min(max, Math.round(n)));
}

export function total(s: Pick<Scored, "trigger" | "icp" | "buyer" | "blocker">) {
  return (
    clamp(s.trigger, WEIGHTS.trigger) +
    clamp(s.icp, WEIGHTS.icp) +
    clamp(s.buyer, WEIGHTS.buyer) +
    clamp(s.blocker, WEIGHTS.blocker)
  );
}

/**
 * Rank options:
 * 1. At most one product per conflict group (the highest scoring one).
 * 2. Products whose trigger is confirmed rank above unconfirmed ones,
 *    so a weak/unconfirmed top pitch never leads (agreed rule, Dec 2026).
 * 3. Drop anything under the minimum score.
 */
export function rankOptions<T extends Scored>(items: T[], minScore = 50, max = 3): (T & { total: number })[] {
  const withTotal = items.map((s) => ({ ...s, total: total(s) }));
  const bestPerGroup = new Map<string, T & { total: number }>();
  for (const s of withTotal) {
    const cur = bestPerGroup.get(s.conflictGroup);
    if (!cur || s.total > cur.total) bestPerGroup.set(s.conflictGroup, s);
  }
  return [...bestPerGroup.values()]
    .filter((s) => s.total >= minScore)
    .sort((a, b) => Number(b.triggerConfirmed) - Number(a.triggerConfirmed) || b.total - a.total)
    .slice(0, max);
}
