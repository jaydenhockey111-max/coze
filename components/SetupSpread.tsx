"use client";

import { motion } from "framer-motion";
import { forwardRef } from "react";
import { type Setup, setupTotal } from "@/data/setups";
import { money } from "@/lib/format";
import { HotspotCanvas, useHotspots } from "./HotspotCanvas";
import { ProductList } from "./ProductList";
import { useRoom } from "./RoomProvider";

const EASE = [0.22, 1, 0.36, 1] as const;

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
        <p className="mt-6 max-w-[52ch] font-serif text-[22px] leading-[1.4] tracking-[-0.005em]">{setup.story}</p>

        <ProductList setup={setup} hotspots={hotspots} />

        <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
          <p className="font-mono text-[13px] text-muted">
            Room total <span className="ml-2 text-[18px] text-ink">{money(setupTotal(setup))}</span>
          </p>
          <button
            type="button"
            onClick={() => {
              if (allSaved) setDrawerOpen(true);
              else setup.products.forEach((p) => add(p.id));
            }}
            className="h-11 rounded-full bg-ink px-5 text-[13.5px] font-semibold text-canvas transition-transform duration-200 hover:-translate-y-px"
          >
            {allSaved ? "View in My Room" : `Add all ${setup.products.length} to My Room`}
          </button>
        </div>
      </div>
    </motion.article>
  );
});
