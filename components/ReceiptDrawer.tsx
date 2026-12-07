"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useMemo, useRef, useState } from "react";
import { PRODUCT_INDEX } from "@/data/setups";
import { money, receiptMoney } from "@/lib/format";
import { useRoom } from "./RoomProvider";

/** Deterministic decorative barcode from the saved ids. */
function barcode(seed: string) {
  let h = 2166136261;
  const bars: number[] = [];
  for (let i = 0; i < 64; i++) {
    h ^= seed.charCodeAt(i % Math.max(seed.length, 1)) || 7;
    h = Math.imul(h, 16777619) >>> 0;
    bars.push((h % 3) + 1);
  }
  return bars;
}

export function ReceiptDrawer() {
  const { saved, checked, drawerOpen, setDrawerOpen, remove, toggleChecked, clear, shareUrl } = useRoom();
  const closeRef = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const [stamp, setStamp] = useState("");

  const items = useMemo(
    () => saved.map((id) => PRODUCT_INDEX[id]).filter((x): x is NonNullable<typeof x> => Boolean(x)),
    [saved],
  );
  const total = items.reduce((s, { product }) => s + product.price, 0);
  const rooms = new Set(items.map((i) => i.setup.id)).size;
  const boughtCount = items.filter(({ product }) => checked.includes(product.id)).length;

  useEffect(() => {
    if (!drawerOpen) return;
    const now = new Date();
    setStamp(
      `${now.toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" })}  ${now.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}`,
    );
    closeRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawerOpen(false);
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [drawerOpen, setDrawerOpen]);

  useEffect(() => {
    if (copied === "idle") return;
    const t = window.setTimeout(() => setCopied("idle"), 2200);
    return () => window.clearTimeout(t);
  }, [copied]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl());
      setCopied("copied");
    } catch {
      setCopied("failed");
    }
  };

  return (
    <AnimatePresence>
      {drawerOpen && (
        <>
          <motion.div
            key="scrim"
            aria-hidden
            className="fixed inset-0 z-[80] bg-[#141311]/45 backdrop-blur-[3px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setDrawerOpen(false)}
          />
          <motion.aside
            key="drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="receipt-title"
            className="fixed inset-y-0 right-0 z-[90] flex w-full max-w-[460px] flex-col bg-surface shadow-lift"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 260, damping: 32 }}
          >
            <div className="flex items-center justify-between px-6 pt-5 pb-3">
              <h2 id="receipt-title" className="font-serif text-[32px] leading-none tracking-[-0.02em]">
                My Room
              </h2>
              <button
                ref={closeRef}
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="grid size-10 place-items-center rounded-full border border-line text-[18px] transition-colors duration-200 hover:border-ink"
                aria-label="Close My Room"
              >
                ×
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 pb-8">
              {/* The receipt prints downward out of the drawer slot. */}
              <motion.div
                initial={{ clipPath: "inset(0 0 100% 0)", y: -12 }}
                animate={{ clipPath: "inset(0 0 0% 0)", y: 0 }}
                transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1], delay: 0.15 }}
                className="receipt-edge bg-paper px-6 pt-7 pb-10 font-mono text-[12.5px] leading-[1.55] text-receipt-ink shadow-[0_18px_40px_-24px_rgba(20,19,17,0.5)]"
              >
                <div className="text-center">
                  <p className="font-serif text-[30px] leading-none tracking-[-0.03em]">COZE</p>
                  <p className="mt-1 text-[11px] opacity-70">Room supply receipt / Issue 01</p>
                  <p className="mt-1 text-[11px] opacity-70">{stamp}</p>
                </div>
                <div className="my-4 border-t border-dashed border-receipt-ink/40" />

                {items.length === 0 ? (
                  <div className="py-6 text-center">
                    <p>Nothing saved yet.</p>
                    <p className="mt-2 text-[11.5px] opacity-70">
                      Tap a terracotta pin on any photo, then &ldquo;+ Add to My Room&rdquo;. Your picks print here.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setDrawerOpen(false);
                        document.getElementById("featured")?.scrollIntoView({ behavior: "smooth" });
                      }}
                      className="mt-5 rounded-full border border-receipt-ink px-4 py-2 font-sans text-[13px] font-semibold"
                    >
                      Start with the featured space
                    </button>
                  </div>
                ) : (
                  <ul>
                    <AnimatePresence initial={false}>
                      {items.map(({ product, setup }, i) => (
                        <motion.li
                          key={product.id}
                          layout
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto", transition: { delay: 0.25 + i * 0.04 } }}
                          exit={{ opacity: 0, height: 0, x: 40 }}
                          className="group overflow-hidden"
                        >
                          <div className="flex gap-3 py-1.5">
                            <span className="w-6 shrink-0 opacity-50">{String(i + 1).padStart(2, "0")}</span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-semibold">{product.brand}</p>
                              <p className="truncate opacity-75">{product.name}</p>
                              <p className="truncate text-[10.5px] opacity-50">from {setup.title}</p>
                            </div>
                            <div className="flex flex-col items-end">
                              <span className="tabular-nums">{receiptMoney(product.price)}</span>
                              <button
                                type="button"
                                onClick={() => remove(product.id)}
                                className="mt-0.5 text-[10.5px] underline decoration-dotted underline-offset-2 opacity-50 hover:opacity-100 focus-visible:opacity-100"
                              >
                                remove
                              </button>
                            </div>
                          </div>
                        </motion.li>
                      ))}
                    </AnimatePresence>
                  </ul>
                )}

                <div className="my-4 border-t border-dashed border-receipt-ink/40" />
                <div className="space-y-0.5">
                  <p className="flex justify-between">
                    <span>Items</span>
                    <span>{items.length}</span>
                  </p>
                  <p className="flex justify-between">
                    <span>Rooms sampled</span>
                    <span>{rooms}</span>
                  </p>
                  <p className="flex justify-between opacity-70">
                    <span>Shipping</span>
                    <span>at each store</span>
                  </p>
                </div>
                <div className="my-3 border-t border-receipt-ink" />
                <p className="flex items-baseline justify-between text-[15px] font-semibold">
                  <span>Total</span>
                  <motion.span
                    key={total}
                    initial={{ y: -6, opacity: 0.2 }}
                    animate={{ y: 0, opacity: 1 }}
                    className="text-[22px] tabular-nums"
                  >
                    {receiptMoney(total)}
                  </motion.span>
                </p>

                <div aria-hidden className="mt-6 flex h-10 items-stretch justify-center gap-[1.5px]">
                  {barcode(saved.join("|") || "coze").map((w, i) => (
                    <span key={i} className="bg-receipt-ink" style={{ width: w, opacity: i % 5 === 0 ? 0 : 1 }} />
                  ))}
                </div>
                <p className="mt-2 text-center text-[10.5px] opacity-60">Thank you for living well.</p>
              </motion.div>

              {items.length > 0 && (
                <>
                  <div className="mt-6 grid gap-2">
                    <button
                      type="button"
                      onClick={copyLink}
                      className="relative h-12 overflow-hidden rounded-full bg-accent text-[14px] font-semibold text-[#F5F2EB] transition-[filter] duration-200 hover:brightness-110"
                    >
                      <AnimatePresence mode="popLayout" initial={false}>
                        <motion.span
                          key={copied}
                          className="block"
                          initial={{ y: 20, opacity: 0 }}
                          animate={{ y: 0, opacity: 1 }}
                          exit={{ y: -20, opacity: 0 }}
                        >
                          {copied === "copied"
                            ? "Link copied. Anyone who opens it sees this room."
                            : copied === "failed"
                              ? "Couldn’t reach the clipboard. Copy from the address bar."
                              : "Copy Shareable Setup Link"}
                        </motion.span>
                      </AnimatePresence>
                    </button>
                  </div>

                  <section aria-labelledby="checklist-title" className="mt-9">
                    <div className="flex items-baseline justify-between">
                      <h3 id="checklist-title" className="font-serif text-[26px] leading-none tracking-[-0.015em]">
                        Shopping checklist
                      </h3>
                      <p className="font-mono text-[12px] text-muted">
                        {boughtCount} of {items.length} bought
                      </p>
                    </div>
                    <div className="mt-3 h-[3px] overflow-hidden rounded-full bg-line">
                      <motion.div
                        className="h-full bg-accent"
                        initial={false}
                        animate={{ width: `${items.length ? (boughtCount / items.length) * 100 : 0}%` }}
                      />
                    </div>
                    <ul className="mt-4">
                      {items.map(({ product }) => {
                        const done = checked.includes(product.id);
                        return (
                          <li key={product.id} className="flex items-center gap-3 border-b border-line py-3">
                            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                              <input
                                type="checkbox"
                                checked={done}
                                onChange={() => toggleChecked(product.id)}
                                className="peer sr-only"
                              />
                              <span
                                aria-hidden
                                className={`grid size-5 shrink-0 place-items-center rounded-[5px] border text-[12px] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent ${
                                  done ? "border-accent bg-accent text-[#F5F2EB]" : "border-muted"
                                }`}
                              >
                                {done ? "✓" : ""}
                              </span>
                              <span className={`min-w-0 truncate text-[14px] ${done ? "text-muted line-through" : ""}`}>
                                {product.name}
                              </span>
                            </label>
                            <span className="font-mono text-[12.5px] text-muted">{money(product.price)}</span>
                            <a
                              href={product.href}
                              target="_blank"
                              rel="noopener noreferrer sponsored"
                              className="shrink-0 rounded-full border border-line px-3 py-1.5 text-[12px] font-medium transition-colors duration-200 hover:border-ink"
                            >
                              Shop at {product.brand} ↗
                            </a>
                          </li>
                        );
                      })}
                    </ul>
                    <button
                      type="button"
                      onClick={clear}
                      className="mt-5 text-[13px] text-muted underline decoration-dotted underline-offset-4 hover:text-ink"
                    >
                      Clear my room
                    </button>
                  </section>
                </>
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
