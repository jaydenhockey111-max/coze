"use client";

import { motion } from "framer-motion";
import { forwardRef, useMemo } from "react";
import { briefFor } from "@/data/roomBriefs";
import { type Setup, setupTotal } from "@/data/setups";
import { money } from "@/lib/format";
import { loadRoomBrief } from "@/lib/planBridge";
import { formatFeetInches } from "@/lib/roomEngine";
import { fitFacts, planRectangle, type FitFacts } from "@/lib/roomFit";
import { HotspotCanvas, useHotspots } from "./HotspotCanvas";
import { ProductList } from "./ProductList";
import { useRoom } from "./RoomProvider";

const EASE = [0.22, 1, 0.36, 1] as const;

/** One plain sentence on what the floor plan leaves you, from the real layout. */
function whyItFits(f: FitFacts, owned: readonly string[]) {
  const walk = f.walkway === null ? "Fits" : f.walkway >= 48 ? "Leaves 48″+ of walkway clearance" : `Leaves ${f.walkway}″ walkway clearance`;
  const desk = f.deskWidth !== null ? ` with a ${f.deskWidth}″ desk` : owned.includes("desk") ? " around your own desk" : "";
  const bed = f.bedStandIn ? `. Your bed stands in at ${f.bedStandIn}` : "";
  return `${walk}${desk}${bed}.`;
}

/**
 * One room as a magazine spread. `flip` mirrors the layout and changes the
 * column split so consecutive spreads never sit on the same grid.
 */
export const SetupSpread = forwardRef<HTMLElement, { setup: Setup; flip: boolean }>(function SetupSpread(
  { setup, flip },
  ref,
) {
  const hotspots = useHotspots();
  const { saved, add, setDrawerOpen } = useRoom();
  const allSaved = setup.products.every((p) => saved.includes(p.id));
  const brief = briefFor(setup.id);
  const facts = useMemo(
    () => (brief ? fitFacts(planRectangle({ ...brief, budget: brief.target })) : null),
    [brief],
  );

  return (
    <motion.article
      ref={ref}
      layout
      initial={{ opacity: 0, y: 40 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.25 } }}
      transition={{ type: "spring", stiffness: 180, damping: 26 }}
      id={`room-${setup.id}`}
      aria-labelledby={`title-${setup.id}`}
      className="scroll-mt-20 grid grid-cols-[minmax(0,1fr)] items-start gap-8 border-t border-line pt-10 lg:grid-cols-12 lg:gap-12 lg:pt-14"
    >
      <div className={flip ? "lg:order-2 lg:col-span-6 lg:col-start-7" : "lg:col-span-7"}>
        <HotspotCanvas
          setup={setup}
          hotspots={hotspots}
          sizes={flip ? "(min-width: 1024px) 45vw, 100vw" : "(min-width: 1024px) 55vw, 100vw"}
          className="rounded-[4px]"
        />
      </div>

      <div
        className={`lg:sticky lg:top-24 ${
          flip ? "lg:order-1 lg:col-span-5 lg:col-start-1" : "lg:col-span-5"
        } flex flex-col`}
      >
        <div className="flex flex-wrap gap-2 text-[12px] font-medium">
          <span className="rounded-full bg-surface px-3 py-1">{setup.mood}</span>
          <span className="rounded-full border border-line px-3 py-1 text-muted">{setup.budget}</span>
        </div>
        <motion.h3
          id={`title-${setup.id}`}
          className="mt-5 font-serif text-[clamp(3rem,6vw,5.5rem)] leading-[0.9] tracking-[-0.035em]"
          initial={{ opacity: 0, y: 30 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-10% 0px" }}
          transition={{ duration: 0.9, ease: EASE }}
        >
          {setup.title}
        </motion.h3>
        <p className="mt-3 text-[14px] text-muted">{setup.dateline}</p>
        {brief && facts && (
          <div data-room-brief className="mt-5 border-y border-ink">
            <dl className="grid grid-cols-[minmax(0,1fr)_auto_auto] divide-x divide-line font-mono text-[12px] tabular-nums">
              <div className="min-w-0 py-2 pr-3">
                <dt className="text-muted">Room job</dt>
                <dd className="mt-0.5 font-sans text-[13.5px] font-medium leading-snug text-ink">{brief.archetype}</dd>
              </div>
              <div className="px-3 py-2">
                <dt className="text-muted">Footprint</dt>
                <dd className="mt-0.5 text-[14px] text-ink">
                  {brief.widthFt}×{brief.lengthFt} ft
                </dd>
              </div>
              <div className="py-2 pl-3">
                <dt className="text-muted">Target</dt>
                <dd className="mt-0.5 text-[14px] text-ink">{money(brief.target)}</dd>
              </div>
            </dl>
            <p className="border-t border-line py-2.5 text-[13.5px] leading-[1.55]">
              <span className="font-semibold">Why it fits</span>{" "}
              <span className="text-muted">
                {whyItFits(facts, brief.owned)}
              </span>
            </p>
          </div>
        )}
        <p className="mt-6 max-w-[52ch] font-serif text-[22px] leading-[1.4] tracking-[-0.005em]">{setup.story}</p>

        <ProductList setup={setup} hotspots={hotspots} />

        <div className="mt-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <p className="font-mono text-[13px] text-muted">
            Room total <span className="ml-2 text-[18px] text-ink">{money(setupTotal(setup))}</span>
          </p>
          {brief && (
            <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 sm:w-auto">
              <button
                type="button"
                data-test-setup={setup.id}
                onClick={() => loadRoomBrief(setup.title, brief, { keepRoom: true })}
                className="h-11 w-full rounded-full bg-ink px-5 text-[13.5px] font-semibold text-canvas transition-transform duration-200 hover:-translate-y-px sm:w-auto"
              >
                Test this setup on my budget →
              </button>
              <button
                type="button"
                data-load-example={setup.id}
                onClick={() => loadRoomBrief(setup.title, brief)}
                className="min-h-11 text-[13px] text-muted underline underline-offset-4 hover:text-ink"
              >
                Load example room ({formatFeetInches(brief.widthFt * 12)} × {formatFeetInches(brief.lengthFt * 12)})
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              if (allSaved) setDrawerOpen(true);
              else setup.products.forEach((p) => add(p.id));
            }}
            className={`h-11 rounded-full px-5 text-[13.5px] font-semibold transition-transform duration-200 hover:-translate-y-px ${
              brief ? "border border-ink" : "bg-ink text-canvas"
            }`}
          >
            {allSaved ? "View in My Room" : `Add all ${setup.products.length} to My Room`}
          </button>
        </div>
      </div>
    </motion.article>
  );
});
