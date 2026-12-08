"use client";

import { AnimatePresence, motion, useMotionValueEvent, useScroll } from "framer-motion";
import { useState } from "react";
import { PRODUCT_INDEX } from "@/data/setups";
import { money } from "@/lib/format";
import { LightSwitch } from "./LightSwitch";
import { useRoom } from "./RoomProvider";

export function Header() {
  const { saved, setDrawerOpen, lastAdded } = useRoom();
  const { scrollY } = useScroll();
  const [scrolled, setScrolled] = useState(false);
  useMotionValueEvent(scrollY, "change", (y) => setScrolled(y > 24));

  const total = saved.reduce((sum, id) => sum + (PRODUCT_INDEX[id]?.product.price ?? 0), 0);

  return (
    <header className="sticky top-0 z-50">
      <motion.div
        className="mx-auto flex h-[68px] max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-8"
        animate={{ paddingTop: scrolled ? 0 : 6 }}
      >
        <motion.div
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10 border-b border-line bg-glass backdrop-blur-xl"
          initial={false}
          animate={{ opacity: scrolled ? 1 : 0 }}
          transition={{ duration: 0.35 }}
        />
        <a href="#top" className="flex items-baseline gap-3" aria-label="COZE, back to top">
          <span className="font-serif text-[30px] leading-none tracking-[-0.03em]">COZE</span>
          <span className="hidden font-mono text-[11px] text-muted sm:inline">Issue 01 / Winter 2026</span>
        </a>

        <nav aria-label="Sections" className="hidden items-center gap-7 text-[13.5px] font-medium text-muted lg:flex">
          <a className="transition-colors duration-200 hover:text-ink" href="#featured">Featured space</a>
          <a className="transition-colors duration-200 hover:text-ink" href="#architect">Room architect</a>
          <a className="transition-colors duration-200 hover:text-ink" href="#rooms">The six rooms</a>
          <a className="transition-colors duration-200 hover:text-ink" href="#colophon">How it works</a>
        </nav>

        <div className="flex items-center gap-2 sm:gap-4">
          <LightSwitch />
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="group flex h-11 items-center gap-2.5 rounded-full bg-ink pr-1.5 pl-4 text-[13.5px] font-semibold text-canvas transition-transform duration-200 hover:-translate-y-px"
            aria-label={`Open My Room receipt, ${saved.length} items, ${money(total)}`}
          >
            <span className="hidden sm:inline">My Room</span>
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
