"use client";

import { AnimatePresence, motion, useMotionValueEvent, useScroll } from "framer-motion";
import { useState } from "react";
import { money } from "@/lib/format";
import { priceOf } from "@/lib/roomItems";
import { LightSwitch } from "./LightSwitch";
import { useRoom } from "./RoomProvider";

export function Header() {
  const { saved, setDrawerOpen, lastAdded } = useRoom();
  const { scrollY } = useScroll();
  const [scrolled, setScrolled] = useState(false);
  useMotionValueEvent(scrollY, "change", (y) => setScrolled(y > 24));

  const total = saved.reduce((sum, id) => sum + priceOf(id), 0);

  return (
    <header className="sticky top-0 z-50">
      <motion.div
        className="mx-auto flex h-[64px] max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-8"
        animate={{ paddingTop: scrolled ? 0 : 6 }}
      >
        <motion.div
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10 border-b border-ink bg-glass backdrop-blur-xl"
          initial={false}
          animate={{ opacity: scrolled ? 1 : 0.0 }}
          transition={{ duration: 0.35 }}
        />
        <a href="#top" className="flex items-baseline gap-3" aria-label="TALO, back to top">
          <span className="font-serif text-[32px] leading-none tracking-[-0.04em]">TALO</span>
          <span className="hidden border-l border-ink pl-3 font-mono text-[11px] leading-tight text-muted sm:inline">
            Issue 01
            <span className="block text-ink">Winter 2026</span>
          </span>
        </a>

        <nav aria-label="Sections" className="hidden items-center gap-7 text-[13.5px] font-medium text-muted lg:flex">
          <a className="transition-colors duration-200 hover:text-ink" href="#featured">Featured space</a>
          <a className="transition-colors duration-200 hover:text-ink" href="#architect">Room architect</a>
          <a className="transition-colors duration-200 hover:text-ink" href="#rooms">The six rooms</a>
          <a className="transition-colors duration-200 hover:text-ink" href="#colophon">How it works</a>
        </nav>

        <div className="flex items-center gap-1 sm:gap-4 max-sm:gap-0.5">
          <LightSwitch />
          <a
            href="#plan"
            data-nav-plan
            onClick={(e) => {
              const bar = document.getElementById("plan");
              if (!bar) return;
              e.preventDefault();
              bar.scrollIntoView({ behavior: "smooth", block: "start" });
              window.history.replaceState(null, "", "#plan");
            }}
            className="flex h-11 items-center rounded-full border border-ink px-3.5 text-[13.5px] font-semibold transition-colors duration-200 hover:bg-ink hover:text-canvas"
          >
            Plan
          </a>
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="group flex h-11 items-center gap-2 rounded-full bg-ink pr-1.5 pl-3.5 text-[13.5px] font-semibold text-canvas transition-transform duration-200 hover:-translate-y-px sm:gap-2.5 sm:pl-4"
            aria-label={`Open My Room receipt, ${saved.length} items, ${money(total)}`}
          >
            <span className="whitespace-nowrap">My Room</span>
            <span className="font-mono text-[12px] font-normal opacity-70 max-sm:hidden">{money(total)}</span>
            <span className="relative grid size-8 place-items-center overflow-hidden rounded-full bg-accent font-mono text-[12px] text-[#F5F2EB]">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={`${saved.length}-${lastAdded ?? ""}`}
                  initial={{ y: 16, scale: 0.6 }}
                  animate={{ y: 0, scale: 1 }}
                  exit={{ y: -16, scale: 0.6 }}
                  transition={{ type: "spring", stiffness: 600, damping: 26 }}
                >
                  {saved.length}
                </motion.span>
              </AnimatePresence>
            </span>
          </button>
        </div>
      </motion.div>
    </header>
  );
}
