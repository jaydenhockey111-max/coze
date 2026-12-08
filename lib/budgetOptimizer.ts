/**
 * TALO budget optimizer: deterministic, same-category, same-style swaps.
 *
 * Given a set of catalog pieces and a target total, it replaces expensive
 * pieces with cheaper catalog items of the exact same category, the same way
 * of standing in the room (floor, tucked, on a surface, underlay) and a shared
 * style, until the total meets the target or nothing cheaper is left.
 *
 * The same inputs always give the same swaps. Each step picks the gentlest
 * swap that closes the remaining gap; if no single swap closes it, it takes
 * the biggest saving available and goes again.
 */

import { CATALOG, type CatalogItem, type Style } from "@/data/catalog";

export interface Swap {
  from: CatalogItem;
  to: CatalogItem;
  saved: number;
}

export interface OptimizerOptions {
  /** Only swap into items tagged with this style. "Any" or undefined: share at least one style with the original. */
  style?: Style | "Any";
  /** Keep the new piece inside the old footprint, so a plan never needs more floor. */
  sameFootprint?: boolean;
  catalog?: readonly CatalogItem[];
}

export interface OptimizerResult {
  swaps: Swap[];
  saved: number;
  before: number;
  after: number;
  target: number;
  /** True when `after` is at or under `target`. */
  reached: boolean;
}

/** Every cheaper stand-in for `item`, cheapest first. */
export function cheaperMatches(
  item: CatalogItem,
  exclude: ReadonlySet<string>,
  { style, sameFootprint, catalog = CATALOG }: OptimizerOptions = {},
): CatalogItem[] {
  return catalog
    .filter(
      (c) =>
        c.id !== item.id &&
        !exclude.has(c.id) &&
        c.category === item.category &&
        c.mount === item.mount &&
        c.price < item.price &&
        (style && style !== "Any" ? c.styles.includes(style) : c.styles.some((s) => item.styles.includes(s))) &&
        (!sameFootprint || (c.widthInches <= item.widthInches && c.depthInches <= item.depthInches)),
    )
    .sort((a, b) => a.price - b.price || a.id.localeCompare(b.id));
}

/** The lowest total reachable by swapping, for the slider's floor. */
export function lowestTotal(items: readonly CatalogItem[], fixed: number, options: OptimizerOptions = {}) {
  return optimizeBudget(items, 0, fixed, options).after;
}

/**
 * @param items  catalog pieces that may be swapped
 * @param target the total to reach, whole USD
 * @param fixed  money in the room that cannot be swapped (lookbook pieces)
 */
export function optimizeBudget(
  items: readonly CatalogItem[],
  target: number,
  fixed = 0,
  options: OptimizerOptions = {},
): OptimizerResult {
  const before = fixed + items.reduce((s, i) => s + i.price, 0);
  const current = new Map(items.map((i) => [i.id, i]));
  const taken = new Set(items.map((i) => i.id));
  const swaps = new Map<string, Swap>(); // keyed by the original id
  const done = new Set<string>();
  let total = before;

  while (total > target) {
    const gap = total - target;
    let pick: { origId: string; from: CatalogItem; to: CatalogItem } | null = null;
    let pickSaving = 0;
    let pickCloses = false;

    for (const orig of items) {
      if (done.has(orig.id)) continue;
      const from = current.get(orig.id);
      if (!from) continue;
      const cands = cheaperMatches(orig, new Set([...taken].filter((id) => id !== orig.id)), options);
      if (cands.length === 0) continue;
      // Gentlest candidate that closes the gap on its own: the priciest one still cheap enough.
      const closing = [...cands].reverse().find((c) => orig.price - c.price >= gap);
      const choice = closing ?? cands[0]!;
      const saving = orig.price - choice.price;
      const closes = Boolean(closing);
      const better =
        !pick ||
        (closes && !pickCloses) ||
        (closes === pickCloses && (closes ? saving < pickSaving : saving > pickSaving)) ||
        (closes === pickCloses && saving === pickSaving && orig.id < pick.origId);
      if (better) {
        pick = { origId: orig.id, from: orig, to: choice };
        pickSaving = saving;
        pickCloses = closes;
      }
    }

    if (!pick) break;
    done.add(pick.origId);
    taken.delete(pick.origId);
    taken.add(pick.to.id);
    current.set(pick.origId, pick.to);
    swaps.set(pick.origId, { from: pick.from, to: pick.to, saved: pickSaving });
    total -= pickSaving;
  }

  // Report swaps in the order the pieces were given.
  const ordered = items.map((i) => swaps.get(i.id)).filter((s): s is Swap => Boolean(s));
  return { swaps: ordered, saved: before - total, before, after: total, target, reached: total <= target };
}
