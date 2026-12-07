"use client";

import { AnimatePresence, motion } from "framer-motion";
import { BUDGETS, MOODS, type Budget, type Mood } from "@/data/setups";

interface Props {
  visible: boolean;
  mood: Mood | null;
  budget: Budget | null;
  count: number;
  onMood: (m: Mood | null) => void;
  onBudget: (b: Budget | null) => void;
}

function Segment<T extends string>({
  group,
  label,
  options,
  value,
  onChange,
}: {
  group: string;
  label: string;
  options: readonly T[];
  value: T | null;
  onChange: (v: T | null) => void;
}) {
  const items: { key: string; label: string; value: T | null }[] = [
    { key: "all", label: "All", value: null },
    ...options.map((o) => ({ key: o, label: o, value: o })),
  ];
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-0.5">
      {items.map((item) => {
        const active = value === item.value;
        return (
          <button
            key={item.key}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(item.value)}
            className={`relative h-9 shrink-0 rounded-full px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors duration-200 ${
              active ? "text-canvas" : "text-muted hover:text-ink"
            }`}
          >
            {active && (
              <motion.span
                layoutId={`dock-${group}`}
                className="absolute inset-0 rounded-full bg-ink"
                transition={{ type: "spring", stiffness: 520, damping: 34 }}
              />
            )}
            <span className="relative">{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function FilterDock({ visible, mood, budget, count, onMood, onBudget }: Props) {
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ y: 120, opacity: 0, scale: 0.9 }}
          animate={{ y: 0, opacity: 1, scale: 1 }}
          exit={{ y: 120, opacity: 0, scale: 0.9 }}
          transition={{ type: "spring", stiffness: 300, damping: 28 }}
          className="fixed inset-x-0 bottom-4 z-40 flex justify-center px-3 sm:bottom-6"
        >
          <div
            role="toolbar"
            aria-label="Filter rooms"
            className="scrollbar-none flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-glass-edge bg-glass p-1.5 shadow-lift backdrop-blur-2xl backdrop-saturate-150"
          >
            <Segment group="mood" label="Mood" options={MOODS} value={mood} onChange={onMood} />
            <span aria-hidden className="mx-1.5 h-6 w-px shrink-0 bg-line" />
            <Segment group="budget" label="Budget" options={BUDGETS} value={budget} onChange={onBudget} />
            <span aria-hidden className="mx-1.5 h-6 w-px shrink-0 bg-line" />
            <span aria-live="polite" className="shrink-0 pr-3 pl-1 font-mono text-[12px] text-muted">
              <motion.span key={count} initial={{ y: -8, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="inline-block">
                {count}
              </motion.span>{" "}
              {count === 1 ? "room" : "rooms"}
            </span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
