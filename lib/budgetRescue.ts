/**
 * TALO budget rescue: "Auto-Fit Under Budget".
 *
 * When a room's merchandise subtotal sits over the person's cap, this finds the
 * least disruptive set of same-function swaps that brings it back under, and
 * proves each one on the real floorplan before keeping it.
 *
 * Rules, in order of priority:
 *  1. Pieces marked "Already Own" are never passed in, so they are never touched
 *     (they cost $0 and keep their floor space in the plan).
 *  2. A swap stays inside one functional category (desk, bed/daybed, storage,
 *     seating, lighting, rug, tech) and one way of standing in the room.
 *  3. Similar Style Estimate pieces go first, dearest first. A verified pilot
 *     piece (Exact Item / Curated Match) is only replaced when every estimate
 *     swap together still cannot reach the cap.
 *  4. A swap is kept only if the re-planned room still places every piece and
 *     introduces no new walkway pinch or door-swing collision.
 *  5. Gentlest reach first. The search widens in tiers, and stops at the first
 *     tier that reaches the cap: (a) the active style, inside the old footprint;
 *     (b) a style the old piece shared; (c) a larger footprint, re-checked on the
 *     floorplan; (d) any style, still the same function.
 *
 * Same inputs, same plan. No randomness, ties break on catalog id.
 */

import { CATALOG, ESTIMATE_PROVENANCE, type CatalogItem, type Style } from "@/data/catalog";
import type { Swap } from "@/lib/budgetOptimizer";
import type { RoomLayout } from "@/lib/roomEngine";
import { clearanceMap } from "@/lib/roomFit";

export const isVerified = (item: CatalogItem) => item.retail.provenance !== ESTIMATE_PROVENANCE;

export interface RescueOptions {
  /** The cap to reach, whole USD. */
  cap: number;
  /** The pieces to buy, in plan order. Owned pieces must not be in this list. */
  items: readonly CatalogItem[];
  /** The active style filter. "Any" lets a stand-in share any style with the piece it replaces. */
  style?: Style | "Any";
  /** Re-plans the room with exactly these ids, as the Room Architect would. */
  plan: (ids: string[]) => RoomLayout;
}

export interface RescueClearance {
  pinches: number;
  doorBlocked: number;
  tightest: number | null;
}

export interface RescuePlan {
  swaps: Swap[];
  /** Ids after the swaps, in the order the pieces were given. */
  ids: string[];
  before: number;
  after: number;
  cap: number;
  /** True when `after` is at or under `cap`. */
  reached: boolean;
  /** Verified pilot pieces that stayed, and ones that had to be replaced. */
  verifiedKept: number;
  verifiedReplaced: number;
  clearanceBefore: RescueClearance;
  clearanceAfter: RescueClearance;
}

type Tier = { footprint: "inside" | "any"; style: "active" | "shared" | "any" };
const TIERS: Tier[] = [
  { footprint: "inside", style: "active" },
  { footprint: "inside", style: "shared" },
  { footprint: "any", style: "shared" },
  { footprint: "any", style: "any" },
];

const sum = (xs: readonly CatalogItem[]) => xs.reduce((s, i) => s + i.price, 0);

function clearanceOf(layout: RoomLayout): RescueClearance {
  const map = clearanceMap(layout);
  return { pinches: map.pinchCount, doorBlocked: map.door?.blockedBy.length ?? 0, tightest: map.tightest };
}

/** Dearest first, then catalog id, so every tie breaks the same way. */
const dearestFirst = (a: CatalogItem, b: CatalogItem) => b.price - a.price || a.id.localeCompare(b.id);

export function planBudgetRescue({ cap, items, style = "Any", plan }: RescueOptions): RescuePlan {
  const ids = items.map((i) => i.id);
  const before = sum(items);
  const baseLayout = plan(ids);
  const base = clearanceOf(baseLayout);

  /** Does the re-planned room still hold every piece, with no new pinch or door collision? */
  const validCache = new Map<string, RescueClearance | null>();
  const valid = (next: readonly string[]): RescueClearance | null => {
    const key = next.join(",");
    if (validCache.has(key)) return validCache.get(key)!;
    const layout = plan([...next]);
    const placed = new Set(layout.placed.filter((p) => !p.owned).map((p) => p.item.id));
    const c = clearanceOf(layout);
    const ok = next.every((id) => placed.has(id)) && c.pinches <= base.pinches && c.doorBlocked <= base.doorBlocked;
    const out = ok ? c : null;
    validCache.set(key, out);
    return out;
  };

  const run = (tier: Tier) => {
    const current = new Map(items.map((i) => [i.id, i]));
    const done = new Set<string>();
    const order = () => items.map((i) => current.get(i.id)!);
    const idsNow = () => order().map((i) => i.id);
    const total = () => sum(order());

    /** Cheaper stand-ins for the piece originally at `orig`, that keep the plan valid. */
    const candidates = (orig: CatalogItem) => {
      const taken = new Set(idsNow().filter((id) => id !== current.get(orig.id)!.id));
      return CATALOG.filter(
        (c) =>
          c.id !== orig.id &&
          !taken.has(c.id) &&
          c.category === orig.category &&
          c.mount === orig.mount &&
          c.price < orig.price &&
          (tier.style === "any" ||
            (tier.style === "active" && style !== "Any" ? c.styles.includes(style) : c.styles.some((s) => orig.styles.includes(s)))) &&
          (tier.footprint === "any" || (c.widthInches <= orig.widthInches && c.depthInches <= orig.depthInches)),
      )
        .sort((a, b) => a.price - b.price || a.id.localeCompare(b.id))
        .filter((c) => valid(items.map((i) => (i.id === orig.id ? c.id : current.get(i.id)!.id))) !== null);
    };

    // Pass 1 swaps estimates only; pass 2 may also replace verified pieces.
    for (const allowVerified of [false, true]) {
      while (total() > cap) {
        const gap = total() - cap;
        type Pick = { orig: CatalogItem; to: CatalogItem; saving: number };
        let closing: Pick | null = null; // smallest sacrifice that closes the gap on its own
        let dearest: Pick | null = null; // otherwise: the dearest piece's biggest saving
        for (const orig of [...items].sort(dearestFirst)) {
          if (done.has(orig.id)) continue;
          if (!allowVerified && isVerified(orig)) continue;
          const cands = candidates(orig);
          if (cands.length === 0) continue;
          // The gentlest closer is the dearest stand-in still cheap enough; a verified piece
          // prefers a verified stand-in when one closes the gap.
          const closers = cands.filter((c) => orig.price - c.price >= gap).sort(dearestFirst);
          const closer = (isVerified(orig) ? closers.find(isVerified) : undefined) ?? closers[0];
          if (closer) {
            const saving = orig.price - closer.price;
            if (!closing || saving < closing.saving) closing = { orig, to: closer, saving };
          } else if (!dearest) {
            const to = cands[0]!; // cheapest first
            dearest = { orig, to, saving: orig.price - to.price };
          }
        }
        const pick = closing ?? dearest;
        if (!pick) break;
        done.add(pick.orig.id);
        current.set(pick.orig.id, pick.to);
      }
      if (total() <= cap) break;
    }

    // Relax: where the cap leaves slack, hand a swapped piece back its dearest stand-in that still fits.
    if (total() <= cap) {
      for (const orig of items) {
        if (!done.has(orig.id)) continue;
        const now = current.get(orig.id)!;
        const slack = cap - total();
        const better = candidates(orig)
          .filter((c) => c.price > now.price && c.price - now.price <= slack)
          .sort(dearestFirst);
        // Keep a verified original's link when a verified stand-in is on offer.
        const best = (isVerified(orig) ? better.find(isVerified) : undefined) ?? better[0];
        if (best) current.set(orig.id, best);
      }
    }

    return { order: order(), total: total() };
  };

  // Take the first tier that reaches the cap; if none does, the one that gets closest.
  let result = run(TIERS[0]!);
  for (const tier of TIERS.slice(1)) {
    if (result.total <= cap) break;
    const next = run(tier);
    if (next.total < result.total) result = next;
  }

  const swaps: Swap[] = items
    .map((from, i) => ({ from, to: result.order[i]! }))
    .filter((s) => s.from.id !== s.to.id)
    .map((s) => ({ ...s, saved: s.from.price - s.to.price }));
  const afterIds = result.order.map((i) => i.id);
  const after = result.total;
  const afterClearance = swaps.length ? (valid(afterIds) ?? base) : base;
  const verifiedBefore = items.filter(isVerified).length;
  const verifiedAfter = result.order.filter(isVerified).length;
  return {
    swaps,
    ids: afterIds,
    before,
    after,
    cap,
    reached: after <= cap,
    verifiedKept: Math.min(verifiedBefore, verifiedAfter),
    verifiedReplaced: swaps.filter((s) => isVerified(s.from) && !isVerified(s.to)).length,
    clearanceBefore: base,
    clearanceAfter: afterClearance,
  };
}
