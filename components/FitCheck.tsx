"use client";

import { useEffect, useState } from "react";
import { FIT_CHECKS, checkForDay, dayNumber } from "@/data/fitChecks";
import { loadPlan } from "@/lib/planBridge";

/**
 * "Today's Fit Check": one practical scenario a day, chosen by the date alone.
 * "Load Check" drops it into the Room Architect; "Another check" steps to the next.
 */
export function FitCheck() {
  // Server and first paint use day 0 so hydration matches; the visitor's own date takes over right after.
  const [offset, setOffset] = useState(0);
  const [day, setDay] = useState(0);
  useEffect(() => setDay(dayNumber()), []);
  const check = checkForDay(day + offset);
  const number = FIT_CHECKS.findIndex((c) => c.id === check.id) + 1;

  return (
    <aside
      data-fit-check
      aria-label="Today's Fit Check"
      className="mb-14 border border-ink lg:mb-20"
    >
      <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-x-6 gap-y-3 px-4 py-3.5 sm:px-5 md:grid-cols-[auto_minmax(0,1fr)_auto]">
        <p className="font-mono text-[11.5px] text-muted tabular-nums">
          {offset === 0 ? "Today’s Fit Check" : "Fit Check"} · {number}/{FIT_CHECKS.length}
        </p>
        <p aria-live="polite" className="font-serif text-[clamp(1.25rem,2.1vw,1.6rem)] leading-[1.2] tracking-[-0.01em]">
          {check.prompt}
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <button
            type="button"
            data-fit-check-load
            onClick={() =>
              loadPlan({
                label: "Today’s Fit Check",
                widthFt: check.widthFt,
                lengthFt: check.lengthFt,
                style: check.style,
                owned: check.owned,
                budget: check.budget,
              })
            }
            className="h-11 rounded-full bg-ink px-5 text-[13.5px] font-semibold whitespace-nowrap text-canvas transition-transform duration-200 hover:-translate-y-px"
          >
            Load Check
          </button>
          <button
            type="button"
            data-fit-check-next
            onClick={() => setOffset((o) => (o + 1) % FIT_CHECKS.length)}
            className="min-h-11 text-[13px] whitespace-nowrap text-muted underline underline-offset-4 hover:text-ink"
          >
            Another check
          </button>
        </div>
      </div>
    </aside>
  );
}
