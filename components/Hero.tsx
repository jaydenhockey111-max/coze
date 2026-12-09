"use client";

import { motion } from "framer-motion";
import type { MouseEvent } from "react";
import { pilotRoomHref } from "@/data/catalog";
import { FEATURED_ID, SETUPS, setupTotal } from "@/data/setups";
import { money } from "@/lib/format";
import { SITE_HOST } from "@/lib/site";
import { HotspotCanvas, useHotspots } from "./HotspotCanvas";
import { ProductList } from "./ProductList";

const EASE = [0.22, 1, 0.36, 1] as const;

/** Jumps to the guided setup bar and puts the cursor in the budget field. */
function startPlanning(e: MouseEvent<HTMLAnchorElement>) {
  const bar = document.getElementById("plan");
  if (!bar) return;
  e.preventDefault();
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  bar.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  window.history.replaceState(null, "", "#plan");
  window.setTimeout(() => {
    const input = document.getElementById("plan-budget") as HTMLInputElement | null;
    input?.focus({ preventScroll: true });
    input?.select();
  }, reduce ? 0 : 650);
}

export function Hero() {
  const setup = SETUPS.find((s) => s.id === FEATURED_ID) ?? SETUPS[0]!;
  const hotspots = useHotspots();

  return (
    <section id="top" className="relative mx-auto max-w-[1440px] px-4 pt-6 pb-20 sm:px-8 lg:pt-4">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-12 lg:gap-8">
        {/* Masthead */}
        <div className="flex flex-col lg:col-span-7 lg:pt-6">
          <h1 className="sr-only">TALO — Issue 01: Spaces Worth Living In</h1>
          <motion.div
            aria-hidden
            className="mb-5 flex items-baseline justify-between gap-4 border-y border-ink py-2 font-mono text-[11.5px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.5 }}
          >
            <span className="whitespace-nowrap">No. 01</span>
            <span className="text-muted max-sm:hidden">Spaces worth living in</span>
            <span className="whitespace-nowrap">{SITE_HOST}</span>
          </motion.div>
          <div aria-hidden className="flex items-end overflow-hidden font-serif leading-[0.78] tracking-[-0.055em] text-[clamp(7.5rem,24vw,21rem)]">
            {"TALO".split("").map((ch, i) => (
              <motion.span
                key={i}
                className="inline-block"
                initial={{ y: "105%", rotate: 6 }}
                animate={{ y: "0%", rotate: 0 }}
                transition={{ duration: 1.1, ease: EASE, delay: 0.08 * i }}
              >
                {ch}
              </motion.span>
            ))}
            <motion.span
              className="mb-[0.06em] ml-[0.04em] inline-block size-[0.1em] shrink-0 bg-accent"
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ type: "spring", stiffness: 420, damping: 24, delay: 0.5 }}
            />
          </div>

          <motion.div
            aria-hidden
            className="mt-4 h-px origin-left bg-ink"
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: 1.2, ease: EASE, delay: 0.45 }}
          />

          <motion.p
            data-hero-subhead
            className="mt-5 max-w-[34ch] font-serif text-[clamp(1.5rem,2.5vw,2.15rem)] leading-[1.18] tracking-[-0.015em]"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.9, ease: EASE, delay: 0.7 }}
          >
            Test if a room&rsquo;s exact look fits your space and $1,200 budget&mdash;with real dimensions, existing-bed
            stand-ins, and verified links.
          </motion.p>

          <div aria-hidden className="mt-8 grid gap-x-8 gap-y-3 sm:grid-cols-[auto_1fr] sm:items-baseline">
            <motion.p
              className="font-mono text-[12px] text-muted"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.7 }}
            >
              Issue 01
            </motion.p>
            <div className="overflow-hidden">
              <motion.p
                className="font-serif text-[clamp(2.4rem,5.2vw,4.6rem)] leading-[0.95] tracking-[-0.03em]"
                initial={{ y: "100%" }}
                animate={{ y: "0%" }}
                transition={{ duration: 1, ease: EASE, delay: 0.6 }}
              >
                Spaces Worth <em className="italic">Living In</em>
              </motion.p>
            </div>
          </div>

          <motion.div
            className="mt-8 flex flex-col gap-4"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.9, ease: EASE, delay: 0.9 }}
          >
            <div className="flex flex-wrap items-center gap-3">
              <a
                href="#plan"
                data-cta-plan
                onClick={startPlanning}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-ink px-7 text-[14px] font-semibold text-canvas transition-transform duration-200 hover:-translate-y-px"
              >
                Plan My Room
                <span aria-hidden className="text-[16px] leading-none">
                  →
                </span>
              </a>
              <a
                href="#rooms"
                data-cta-browse
                className="inline-flex h-12 items-center justify-center rounded-full border border-ink px-6 text-[14px] font-semibold transition-colors duration-200 hover:bg-ink hover:text-canvas"
              >
                Test the 6 Room Setups
              </a>
            </div>
            <a
              href={pilotRoomHref()}
              data-cta-pilot
              className="inline-flex min-h-11 w-fit items-center text-[13.5px] text-muted underline underline-offset-4 hover:text-ink"
            >
              Or open the verified bedroom and desk pilot →
            </a>
          </motion.div>

          <motion.nav
            aria-label="In this issue"
            className="mt-14 hidden lg:block"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 1, delay: 1.2 }}
          >
            <h2 className="font-serif text-[22px] italic text-muted">In this issue</h2>
            <ul className="mt-3 grid grid-cols-2 gap-x-8 border-t border-line">
              {SETUPS.map((s) => (
                <li key={s.id} className="border-b border-line">
                  <a
                    href={`#room-${s.id}`}
                    className="group flex items-baseline justify-between gap-4 py-3 transition-colors duration-200"
                  >
                    <span className="font-serif text-[24px] leading-none tracking-[-0.015em] transition-transform duration-300 ease-[var(--ease-editorial)] group-hover:translate-x-1.5 group-hover:text-accent">
                      {s.title}
                    </span>
                    <span className="shrink-0 text-[12px] text-muted">{s.mood}</span>
                  </a>
                </li>
              ))}
            </ul>
          </motion.nav>
        </div>

        {/* Featured Space */}
        <motion.div
          id="featured"
          className="scroll-mt-24 lg:col-span-5"
          initial={{ opacity: 0, y: 40, rotate: 1.2 }}
          animate={{ opacity: 1, y: 0, rotate: 0 }}
          transition={{ duration: 1.2, ease: EASE, delay: 0.25 }}
        >
          <div className="relative">
            <HotspotCanvas
              setup={setup}
              hotspots={hotspots}
              priority
              sizes="(min-width: 1024px) 40vw, 100vw"
              className="rounded-[4px] shadow-lift lg:mx-auto lg:w-[min(100%,calc((100dvh-150px)*0.8))]"
            />
            <span className="absolute -top-3 left-4 z-30 rounded-full bg-accent px-3 py-1 font-mono text-[11px] text-[#F5F2EB]">
              Featured space
            </span>
          </div>
          <div className="mt-4 flex items-start justify-between gap-6">
            <div>
              <h2 className="font-serif text-[30px] leading-none tracking-[-0.02em]">{setup.title}</h2>
              <p className="mt-1.5 text-[13.5px] text-muted">{setup.dateline}</p>
            </div>
            <p className="shrink-0 text-right font-mono text-[12px] leading-relaxed text-muted">
              {setup.products.length} objects
              <span className="block text-ink">{money(setupTotal(setup))}</span>
            </p>
          </div>
          <ProductList setup={setup} hotspots={hotspots} compact />
        </motion.div>
      </div>
    </section>
  );
}
