"use client";

import { AnimatePresence, LayoutGroup, motion, useInView } from "framer-motion";
import { useCallback, useMemo, useRef, useState } from "react";
import { SETUPS, type Budget, type Mood } from "@/data/setups";
import { FilterDock } from "./FilterDock";
import { FitCheck } from "./FitCheck";
import { SetupSpread } from "./SetupSpread";

export function Rooms() {
  const [mood, setMood] = useState<Mood | null>(null);
  const [budget, setBudget] = useState<Budget | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const inView = useInView(sectionRef, { margin: "-35% 0px -20% 0px" });

  // Keep the reader anchored at the top of the list when results shrink.
  const settle = useCallback(() => {
    const top = sectionRef.current?.getBoundingClientRect().top ?? 0;
    if (top < 0) sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const visible = useMemo(
    () => SETUPS.filter((s) => (!mood || s.mood === mood) && (!budget || s.budget === budget)),
    [mood, budget],
  );

  return (
    <section ref={sectionRef} id="rooms" aria-labelledby="rooms-title" className="relative mx-auto max-w-[1440px] scroll-mt-20 px-4 pb-40 sm:px-8">
      <div className="mb-12 grid gap-6 lg:grid-cols-12 lg:items-end">
        <h2 id="rooms-title" className="font-serif text-[clamp(3.5rem,9vw,8.5rem)] leading-[0.85] tracking-[-0.045em] lg:col-span-7">
          The six rooms
        </h2>
        <p className="max-w-[44ch] text-[15px] leading-[1.65] text-muted lg:col-span-4 lg:col-start-9">
          Each room has a job: a real footprint, a target budget and a floor plan that works. Test any of them on your own budget, or filter by feeling and spend. Prices are typical retail estimates.
        </p>
      </div>

      <FitCheck />

      <LayoutGroup>
        <div className="flex flex-col gap-20 lg:gap-28">
          <AnimatePresence mode="popLayout">
            {visible.map((setup, i) => (
              <SetupSpread key={setup.id} setup={setup} flip={i % 2 === 1} />
            ))}
          </AnimatePresence>

          <AnimatePresence>
            {visible.length === 0 && (
              <motion.div
                key="empty"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="border-t border-line pt-14 text-center"
              >
                <p className="font-serif text-[44px] leading-none tracking-[-0.02em]">No room fits both filters yet.</p>
                <p className="mx-auto mt-4 max-w-[46ch] text-[15px] text-muted">
                  This issue has no {mood} room in the {budget} range. Pick another budget, or see every {mood} room.
                </p>
                <button
                  type="button"
                  onClick={() => setBudget(null)}
                  className="mt-7 h-11 rounded-full bg-ink px-6 text-[14px] font-semibold text-canvas"
                >
                  Show all {mood} rooms
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </LayoutGroup>

      <FilterDock
        visible={inView}
        mood={mood}
        budget={budget}
        count={visible.length}
        onMood={(m) => {
          setMood(m);
          settle();
        }}
        onBudget={(b) => {
          setBudget(b);
          settle();
        }}
      />
    </section>
  );
}
