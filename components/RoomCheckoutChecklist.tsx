"use client";

import { motion } from "framer-motion";
import { useId, useState } from "react";
import { ESTIMATE_PROVENANCE, type Retail } from "@/data/catalog";
import { ProvenanceTag } from "./ProvenanceTag";
import { RetailLink } from "./RetailLink";
import { money } from "@/lib/format";
import { SITE_URL } from "@/lib/site";

export interface CheckoutItem {
  id: string;
  brand: string;
  name: string;
  price: number;
  href: string;
  retail: Retail;
}

interface Props {
  items: readonly CheckoutItem[];
  checked: readonly string[];
  total: number;
  onToggle: (id: string) => void;
}

export function RoomCheckoutChecklist({ items, checked, total, onToggle }: Props) {
  const headingId = useId();
  const purchased = new Set(checked);
  const bought = items.filter(({ id }) => purchased.has(id));
  const spent = bought.reduce((sum, { price }) => sum + price, 0);
  const progress = `${bought.length} of ${items.length} ${items.length === 1 ? "piece" : "pieces"} purchased • ${money(spent)} / ${money(total)}`;
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "manual">("idle");

  const shoppingList = () => [
    "# My Room shopping list",
    "",
    ...items.flatMap(({ id, brand, name, price, href, retail }) => [
      `- [${purchased.has(id) ? "x" : " "}] ${brand} ${name} — ${money(price)} · ${retail.provenance}`,
      `  ${href}`,
      ...(retail.provenance !== ESTIMATE_PROVENANCE && retail.installationNote ? [`  ${retail.installationNote}`] : []),
    ]),
    "",
    `Est. merchandise subtotal (excl. tax/shipping) — ${money(total)}`,
    SITE_URL,
  ].join("\n");

  const copyShoppingList = async () => {
    try {
      await navigator.clipboard.writeText(shoppingList());
      setCopyStatus("copied");
    } catch {
      setCopyStatus("manual");
    }
  };

  return (
    <section aria-labelledby={headingId} className="mt-9">
      <h3 id={headingId} className="font-serif text-[28px] leading-none tracking-[-0.015em]">
        Shop whole room
      </h3>
      <p role="status" className="mt-2 font-mono text-[12px] leading-relaxed text-muted tabular-nums">
        {progress}
      </p>
      <div
        role="progressbar"
        aria-label="Purchase progress"
        aria-valuemin={0}
        aria-valuemax={items.length}
        aria-valuenow={bought.length}
        aria-valuetext={progress}
        className="mt-3 h-1 overflow-hidden rounded-full bg-line"
      >
        <motion.div
          className="h-full origin-left bg-accent"
          initial={false}
          animate={{ scaleX: bought.length / items.length }}
        />
      </div>
      <ul className="mt-3">
        {items.map(({ id, brand, name, price, href, retail }) => {
          const done = purchased.has(id);
          return (
            <li key={id} className="flex items-center gap-3 border-b border-line py-2">
              <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  checked={done}
                  onChange={() => onToggle(id)}
                  className="peer sr-only"
                />
                <span
                  aria-hidden
                  className={`grid size-5 shrink-0 place-items-center rounded-[4px] border text-[12px] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent ${done ? "border-accent text-accent" : "border-muted"}`}
                >
                  {done ? "✓" : ""}
                </span>
                <span className="min-w-0">
                  <span className={`block text-[13px] leading-snug [overflow-wrap:anywhere] ${done ? "text-muted line-through" : ""}`}>
                    {brand} {name}
                  </span>
                  <span className="mt-0.5 block font-mono text-[12px] text-muted tabular-nums">
                    {money(price)}
                    <ProvenanceTag provenance={retail.provenance} className="ml-2" />
                  </span>
                  {retail.provenance !== ESTIMATE_PROVENANCE && retail.installationNote && (
                    <span className="mt-0.5 block text-[11px] leading-snug text-muted">{retail.installationNote}</span>
                  )}
                </span>
              </label>
              <RetailLink
                href={href}
                retail={retail}
                productName={`${brand} ${name}`}
                className="grid min-h-11 shrink-0 place-items-center rounded-full border border-line px-3 text-[12px] font-semibold hover:border-ink"
              />
            </li>
          );
        })}
      </ul>

      <button
        type="button"
        onClick={copyShoppingList}
        className="mt-4 min-h-11 w-full rounded-full border border-line px-4 py-2 text-[13px] font-semibold hover:border-ink"
      >
        Copy shopping list (Markdown / text)
      </button>
      <p role="status" className="text-[12px] text-muted empty:hidden">
        {copyStatus === "copied" ? "Shopping list copied." : ""}
      </p>
      {copyStatus === "manual" && (
        <label className="mt-2 block text-[12px] text-muted">
          Select and copy the shopping list.
          <textarea
            readOnly
            value={shoppingList()}
            onFocus={(event) => event.currentTarget.select()}
            className="mt-1 block w-full rounded-sm border border-line bg-canvas p-2 font-mono text-ink"
            rows={5}
          />
        </label>
      )}
    </section>
  );
}
