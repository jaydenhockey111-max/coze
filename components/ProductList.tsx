"use client";

import { AnimatePresence, motion } from "framer-motion";
import { ESTIMATE_PROVENANCE } from "@/data/catalog";
import { shopLabel, type Setup } from "@/data/setups";
import { money } from "@/lib/format";
import type { Hotspots } from "./HotspotCanvas";
import { ProvenanceTag } from "./ProvenanceTag";
import { useRoom } from "./RoomProvider";

/**
 * Shopping list for a room. Hovering a row with a visible match lights up its pin.
 */
export function ProductList({ setup, hotspots, compact = false }: { setup: Setup; hotspots: Hotspots; compact?: boolean }) {
  const { isSaved, toggleSaved } = useRoom();

  return (
    <ul data-product-list className={`mt-5 border-t border-line ${compact ? "hidden lg:block" : ""}`}>
      {setup.products.map((product) => {
        const saved = isSaved(product.id);
        const lit = hotspots.active === product.id;
        return (
          <li
            key={product.id}
            onPointerEnter={(e) => e.pointerType === "mouse" && product.pin && hotspots.hoverOpen(product.id)}
            onPointerLeave={(e) => e.pointerType === "mouse" && product.pin && hotspots.hoverClose()}
            className="relative flex items-center gap-4 border-b border-line py-2.5"
          >
            <motion.span
              aria-hidden
              className="absolute inset-y-0 -left-3 w-[3px] origin-top bg-accent"
              initial={false}
              animate={{ scaleY: lit ? 1 : 0 }}
            />
            <div className="min-w-0 flex-1">
              <p className={`truncate text-[14px] ${compact ? "" : "sm:text-[15px]"}`}>
                <span className="font-semibold">{product.brand}</span>{" "}
                <span className="text-muted">{product.name}</span>
              </p>
              <ProvenanceTag provenance={product.retail?.provenance ?? ESTIMATE_PROVENANCE} className="mt-1" />
              {product.match === "similar" && (
                <p className="mt-0.5 font-mono text-[10.5px] text-muted">Similar pick, not the exact piece</p>
              )}
              {!product.pin && (
                <a
                  href={product.href}
                  target="_blank"
                  rel="noopener noreferrer sponsored"
                  aria-label={`${shopLabel(product)}: ${product.brand} ${product.name}`}
                  className="mt-1 inline-flex min-h-8 items-center text-[12px] text-muted underline underline-offset-4 hover:text-ink"
                >
                  {shopLabel(product)} ↗
                </a>
              )}
            </div>
            <span className="font-mono text-[13px] tabular-nums">{money(product.price)}</span>
            <motion.button
              type="button"
              onClick={() => toggleSaved(product.id)}
              whileTap={{ scale: 0.85 }}
              aria-pressed={saved}
              aria-label={saved ? `Remove ${product.name} from My Room` : `Add ${product.name} to My Room`}
              className="group -my-1.5 -mr-1.5 grid size-11 shrink-0 place-items-center"
            >
              <span
                className={`grid size-8 place-items-center rounded-full border text-[15px] transition-colors duration-200 ${
                  saved ? "border-accent bg-accent text-[#F5F2EB]" : "border-line group-hover:border-ink"
                }`}
              >
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span
                    key={saved ? "y" : "n"}
                    initial={{ rotate: -90, scale: 0 }}
                    animate={{ rotate: 0, scale: 1 }}
                    exit={{ rotate: 90, scale: 0 }}
                  >
                    {saved ? "✓" : "+"}
                  </motion.span>
                </AnimatePresence>
              </span>
            </motion.button>
          </li>
        );
      })}
    </ul>
  );
}
