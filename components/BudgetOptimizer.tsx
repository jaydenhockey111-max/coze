"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useId, useMemo, useState } from "react";
import type { CatalogItem } from "@/data/catalog";
import { lowestTotal, optimizeBudget, type OptimizerOptions, type Swap } from "@/lib/budgetOptimizer";
import { money } from "@/lib/format";

const EASE = [0.22, 1, 0.36, 1] as const;

/**
 * "Optimize Budget": a target slider over the swappable pieces, the exact
 * swaps the optimizer would make, and one button to apply them.
 */
export function BudgetOptimizer({
  items,
  fixed = 0,
  options,
  onApply,
  note,
  compact,
  cap,
}: {
  /** Catalog pieces that may be swapped. */
  items: CatalogItem[];
  /** Money in the room the optimizer cannot touch. */
  fixed?: number;
  options?: OptimizerOptions;
  onApply: (swaps: Swap[]) => void;
  /** One line under the title saying what the swaps keep the same. */
  note?: string;
  compact?: boolean;
  /** The person's budget cap. Adds a one-tap preset that aims for it. */
  cap?: number;
}) {
  const uid = useId();
  const before = fixed + items.reduce((s, i) => s + i.price, 0);
  const signature = items.map((i) => i.id).join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const floor = useMemo(() => lowestTotal(items, fixed, options), [signature, fixed, options?.style, options?.sameFootprint]);
  const [target, setTarget] = useState(before);
  const [applied, setApplied] = useState<{ saved: number; count: number } | null>(null);

  // Keep the target inside the range as the room changes.
  useEffect(() => {
    setTarget((t) => Math.min(before, Math.max(floor, t)));
  }, [before, floor]);

  useEffect(() => {
    if (!applied) return;
    const t = window.setTimeout(() => setApplied(null), 3200);
    return () => window.clearTimeout(t);
  }, [applied]);

  const result = useMemo(
    () => optimizeBudget(items, target, fixed, options),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signature, target, fixed, options?.style, options?.sameFootprint],
  );

  const room = before - floor;
  // Drop presets that land on the same figure as a later one (Leanest wins).
  const presets = [
    { label: "−10%", value: Math.max(floor, Math.round(before * 0.9)) },
    { label: "−25%", value: Math.max(floor, Math.round(before * 0.75)) },
    ...(cap !== undefined && cap < before ? [{ label: `Fit ${money(cap)}`, value: Math.max(floor, cap) }] : []),
    { label: "Leanest", value: floor },
  ].filter((p, i, all) => p.value < before && !all.slice(i + 1).some((q) => q.value === p.value));
  const n = result.swaps.length;

  return (
    <section aria-labelledby={`${uid}-title`} data-budget-optimizer className="text-ink">
      <div className="flex items-baseline justify-between gap-3">
        <h3
          id={`${uid}-title`}
          className={`font-serif leading-none tracking-[-0.02em] ${compact ? "text-[26px]" : "text-[30px]"}`}
        >
          Optimize Budget
        </h3>
        <span className="font-mono text-[12px] text-muted tabular-nums">now {money(before)}</span>
      </div>
      {note && <p className="mt-2 max-w-[44ch] text-[13px] leading-[1.6] text-muted">{note}</p>}

      {items.length === 0 ? (
        <p className="mt-4 text-[13px] leading-[1.6] text-muted">
          Add pieces from the Room Architect and the optimizer can trade them for leaner matches.
        </p>
      ) : room <= 0 ? (
        <p className="mt-4 text-[13px] leading-[1.6] text-muted">
          Every piece is already the leanest match in its category and style.
        </p>
      ) : (
        <>
          <div className="mt-5">
            <div className="flex items-baseline justify-between">
              <label htmlFor={`${uid}-range`} className="text-[12.5px] text-muted">
                Target budget
              </label>
              <span className="font-mono text-[20px] tracking-[-0.02em] tabular-nums">{money(target)}</span>
            </div>
            <input
              id={`${uid}-range`}
              type="range"
              min={floor}
              max={before}
              step={1}
              value={target}
              onChange={(e) => setTarget(Number(e.target.value))}
              aria-valuetext={`${money(target)} target`}
              className="optimizer-range mt-2 w-full"
              style={{ ["--fill" as string]: `${((before - target) / Math.max(1, room)) * 100}%` }}
            />
            <div className="mt-1 flex justify-between font-mono text-[11px] text-muted tabular-nums">
              <span>{money(floor)} leanest</span>
              <span>{money(before)}</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {presets.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setTarget(p.value)}
                  aria-pressed={target === p.value}
                  className={`h-9 rounded-full border px-3.5 font-mono text-[12px] transition-colors duration-200 ${
                    target === p.value ? "border-accent text-accent" : "border-line text-muted hover:border-ink hover:text-ink"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div aria-live="polite" className="mt-5 border-t border-line pt-4">
            {n === 0 ? (
              <p className="text-[13px] leading-[1.6] text-muted">
                Slide the target below {money(before)} to see which pieces could swap.
              </p>
            ) : (
              <>
                <p className="font-mono text-[14px] tabular-nums">
                  Saved <span className="text-accent">{money(result.saved)}</span> across {n} {n === 1 ? "item" : "items"}
                </p>
                {!result.reached && (
                  <p className="mt-1 text-[12.5px] leading-[1.55] text-muted">
                    The closest the catalog gets is {money(result.after)}.
                  </p>
                )}
                <ul className="mt-3">
                  <AnimatePresence initial={false}>
                    {result.swaps.map((s) => (
                      <motion.li
                        key={`${s.from.id}>${s.to.id}`}
                        layout
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.35, ease: EASE }}
                        className="overflow-hidden"
                      >
                        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 border-b border-line py-2">
                          <p className="min-w-0 truncate text-[12.5px] text-muted line-through decoration-muted/60">
                            {s.from.brand} {s.from.name}
                          </p>
                          <span className="font-mono text-[12px] text-accent tabular-nums">−{money(s.saved)}</span>
                          <p className="min-w-0 truncate text-[13px]">
                            <span aria-hidden className="text-muted">→ </span>
                            <span className="sr-only">becomes </span>
                            {s.to.brand} {s.to.name}
                          </p>
                          <span className="font-mono text-[12px] text-muted tabular-nums">{money(s.to.price)}</span>
                        </div>
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
              </>
            )}
          </div>

          <button
            type="button"
            disabled={n === 0}
            onClick={() => {
              setApplied({ saved: result.saved, count: n });
              onApply(result.swaps);
            }}
            className="mt-4 h-11 w-full rounded-full bg-ink px-5 text-[13.5px] font-semibold text-canvas transition-[opacity,transform] duration-200 hover:-translate-y-px disabled:pointer-events-none disabled:opacity-35"
          >
            {n === 0 ? "Nothing to apply yet" : `Apply ${n} ${n === 1 ? "swap" : "swaps"}, save ${money(result.saved)}`}
          </button>
        </>
      )}
      <AnimatePresence>
        {applied && (
          <motion.p
            key="applied"
            role="status"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="mt-3 font-mono text-[12px] text-muted tabular-nums"
          >
            ✓ Swapped {applied.count} {applied.count === 1 ? "piece" : "pieces"}, {money(applied.saved)} back in your pocket.
          </motion.p>
        )}
      </AnimatePresence>
    </section>
  );
}
