"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { ESTIMATE_PROVENANCE } from "@/data/catalog";
import { photoUrl, shopLabel, type Product, type Setup } from "@/data/setups";
import { useRoom } from "./RoomProvider";
import { money } from "@/lib/format";
import { ProvenanceTag } from "./ProvenanceTag";

/* ──────────────────────────────────────────────────────────────
   useHotspots — shared open/close logic so a canvas and its
   product list can drive the same active pin.
   Hover opens (mouse only), click pins it open (all inputs),
   Escape or an outside click closes.
   ────────────────────────────────────────────────────────────── */
export function useHotspots() {
  const [active, setActive] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  const closeTimer = useRef<number | null>(null);

  const cancelClose = useCallback(() => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  }, []);

  const close = useCallback(() => {
    cancelClose();
    setActive(null);
    setPinned(false);
  }, [cancelClose]);

  const hoverOpen = useCallback(
    (id: string) => {
      cancelClose();
      if (active !== id) setPinned(false);
      setActive(id);
    },
    [active, cancelClose],
  );

  const hoverClose = useCallback(() => {
    if (pinned) return;
    cancelClose();
    closeTimer.current = window.setTimeout(() => setActive(null), 220);
  }, [pinned, cancelClose]);

  const toggle = useCallback(
    (id: string) => {
      cancelClose();
      if (active === id && pinned) {
        setActive(null);
        setPinned(false);
      } else {
        setActive(id);
        setPinned(true);
      }
    },
    [active, pinned, cancelClose],
  );

  useEffect(() => () => cancelClose(), [cancelClose]);

  return { active, pinned, hoverOpen, hoverClose, cancelClose, toggle, close };
}

export type Hotspots = ReturnType<typeof useHotspots>;

const isMouse = (e: ReactPointerEvent) => e.pointerType === "mouse";

/* ──────────────────────────────────────────────────────────────
   HotspotCanvas
   ────────────────────────────────────────────────────────────── */
interface CanvasProps {
  setup: Setup;
  hotspots: Hotspots;
  priority?: boolean;
  sizes?: string;
  className?: string;
}

export function HotspotCanvas({ setup, hotspots, priority, sizes, className = "" }: CanvasProps) {
  const pinRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const figureRef = useRef<HTMLElement>(null);
  const { active, close } = hotspots;
  const activeProduct = setup.products.find((p) => p.id === active && p.pin) ?? null;
  const activePin = activeProduct?.pin;
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);

  // The image can finish loading before React hydrates, so onLoad never fires.
  useEffect(() => {
    if (imgRef.current?.complete) setLoaded(true);
  }, []);

  // Escape closes and hands focus back to the pin.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        pinRefs.current[active]?.focus();
        close();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (figureRef.current?.contains(t)) return;
      if ((t as Element).closest?.("[data-spec-card]")) return;
      if ((t as Element).closest?.("[data-product-list]")) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [active, close]);

  const srcSet = [480, 720, 960, 1280, 1600].map((w) => `${photoUrl(setup.photo, w)} ${w}w`).join(", ");

  return (
    <figure
      ref={figureRef}
      className={`group/canvas relative isolate aspect-[4/5] overflow-hidden bg-surface ${className}`}
    >
      <motion.img
        ref={imgRef}
        src={photoUrl(setup.photo, 960)}
        srcSet={srcSet}
        sizes={sizes ?? "(min-width: 1024px) 50vw, 100vw"}
        alt={`${setup.title}: ${setup.dateline}`}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : "auto"}
        decoding="async"
        onLoad={() => setLoaded(true)}
        initial={{ scale: 1.08, opacity: 0 }}
        animate={loaded ? { scale: active ? 1.025 : 1, opacity: 1 } : undefined}
        transition={{ duration: 1.4, ease: [0.22, 1, 0.36, 1] }}
        className="photo-warmth absolute inset-0 h-full w-full object-cover"
        style={{ transformOrigin: activePin ? `${activePin.x}% ${activePin.y}%` : "50% 50%" }}
      />

      <div aria-hidden className="photo-tint pointer-events-none absolute inset-0" />

      {/* Spotlight dim: everything except a soft circle around the active pin. */}
      <motion.div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-10"
        initial={false}
        animate={{ opacity: activeProduct ? 1 : 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        style={{
          background: activePin
            ? `radial-gradient(circle at ${activePin.x}% ${activePin.y}%, transparent 0, transparent 64px, rgba(20,19,17,0.5) 190px)`
            : undefined,
        }}
      />

      {setup.products.map((product, i) =>
        product.pin ? (
          <Pin
            key={product.id}
            product={product}
            position={product.pin}
            index={i}
            hotspots={hotspots}
            revealed={loaded}
            ref={(el) => {
              pinRefs.current[product.id] = el;
            }}
          />
        ) : null,
      )}

      <SpecCardPortal
        product={activeProduct}
        anchor={activeProduct ? pinRefs.current[activeProduct.id] ?? null : null}
        hotspots={hotspots}
      />
    </figure>
  );
}

/* ──────────────────────────────────────────────────────────────
   Pin
   ────────────────────────────────────────────────────────────── */
interface PinProps {
  product: Product;
  position: NonNullable<Product["pin"]>;
  index: number;
  hotspots: Hotspots;
  revealed: boolean;
  ref: (el: HTMLButtonElement | null) => void;
}

function Pin({ product, position, index, hotspots, revealed, ref }: PinProps) {
  const { active, hoverOpen, hoverClose, toggle } = hotspots;
  const { isSaved } = useRoom();
  const isActive = active === product.id;
  const saved = isSaved(product.id);

  return (
    <motion.button
      ref={ref}
      type="button"
      aria-label={`${product.match === "similar" ? "Similar pick: " : ""}${product.brand} ${product.name}, ${money(product.price)}`}
      aria-expanded={isActive}
      aria-controls={isActive ? `spec-${product.id}` : undefined}
      onPointerEnter={(e) => isMouse(e) && hoverOpen(product.id)}
      onPointerLeave={(e) => isMouse(e) && hoverClose()}
      onFocus={() => hoverOpen(product.id)}
      onClick={() => toggle(product.id)}
      initial={{ scale: 0, opacity: 0 }}
      animate={revealed ? { scale: 1, opacity: 1 } : undefined}
      transition={{ type: "spring", stiffness: 420, damping: 18, delay: 0.5 + index * 0.08 }}
      className="absolute z-20 -ml-[22px] -mt-[22px] grid size-11 cursor-pointer place-items-center rounded-full focus-visible:outline-offset-0"
      style={{ left: `${position.x}%`, top: `${position.y}%` }}
    >
      {!isActive && <span aria-hidden className="pin-ring absolute inset-[13px] rounded-full bg-accent" />}
      <motion.span
        aria-hidden
        animate={{ scale: isActive ? 1.25 : 1, rotate: isActive && !saved ? 45 : 0 }}
        whileHover={{ scale: 1.3 }}
        transition={{ type: "spring", stiffness: 500, damping: 22 }}
        className={`relative grid size-[18px] place-items-center rounded-full border-[1.5px] border-[#F5F2EB] shadow-[0_2px_10px_rgba(24,23,21,0.35)] ${
          saved ? "bg-[#F5F2EB]" : "bg-accent"
        }`}
      >
        {saved ? (
          <svg viewBox="0 0 10 10" className="size-2.5">
            <path d="M2 5.2 4.2 7.3 8 2.8" fill="none" stroke="var(--color-accent)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          <>
            {/* plus mark; rotates into an × while its card is open */}
            <span className="absolute h-[1.5px] w-2 bg-[#F5F2EB]" />
            <span className="absolute h-2 w-[1.5px] bg-[#F5F2EB]" />
          </>
        )}
      </motion.span>
    </motion.button>
  );
}

/* ──────────────────────────────────────────────────────────────
   Spec card — portalled to <body> with position: fixed so no
   transformed or overflow-hidden ancestor can clip it. Placement
   flips left/right and clamps to the viewport (edge detection).
   ────────────────────────────────────────────────────────────── */
const GAP = 16;
const MARGIN = 12;
const HEADER = 76;

interface Placement {
  top: number;
  left: number;
  side: "left" | "right" | "below" | "above";
  originX: number;
  originY: number;
}

function place(anchor: DOMRect, w: number, h: number): Placement {
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const cx = anchor.left + anchor.width / 2;
  const cy = anchor.top + anchor.height / 2;
  const clampY = (y: number) => Math.min(Math.max(y, HEADER + 8), Math.max(HEADER + 8, vh - h - MARGIN));
  const clampX = (x: number) => Math.min(Math.max(x, MARGIN), Math.max(MARGIN, vw - w - MARGIN));

  const roomRight = vw - anchor.right - GAP - MARGIN;
  const roomLeft = anchor.left - GAP - MARGIN;

  let side: Placement["side"];
  let left: number;
  let top: number;

  if (roomRight >= w) {
    side = "right";
    left = anchor.right + GAP;
    top = clampY(cy - h / 2);
  } else if (roomLeft >= w) {
    side = "left";
    left = anchor.left - GAP - w;
    top = clampY(cy - h / 2);
  } else {
    // Narrow screens: stack above or below the pin, whichever has room.
    left = clampX(cx - w / 2);
    const below = anchor.bottom + GAP;
    if (below + h <= vh - MARGIN || anchor.top < vh / 2) {
      side = "below";
      top = Math.min(below, vh - h - MARGIN);
    } else {
      side = "above";
      top = Math.max(anchor.top - GAP - h, HEADER + 8);
    }
  }

  return {
    top,
    left,
    side,
    originX: Math.min(Math.max(cx - left, 0), w),
    originY: Math.min(Math.max(cy - top, 0), h),
  };
}

function SpecCardPortal({
  product,
  anchor,
  hotspots,
}: {
  product: Product | null;
  anchor: HTMLElement | null;
  hotspots: Hotspots;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return createPortal(
    <AnimatePresence>
      {product && anchor && <SpecCard key={product.id} product={product} anchor={anchor} hotspots={hotspots} />}
    </AnimatePresence>,
    document.body,
  );
}

function SpecCard({ product, anchor, hotspots }: { product: Product; anchor: HTMLElement; hotspots: Hotspots }) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Placement | null>(null);
  const { isSaved, toggleSaved } = useRoom();
  const saved = isSaved(product.id);
  const { close } = hotspots;

  const measure = useCallback(() => {
    const el = cardRef.current;
    if (!el) return;
    const rect = anchor.getBoundingClientRect();
    // Hide if the pin has scrolled out of view.
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      close();
      return;
    }
    setPos(place(rect, el.offsetWidth, el.offsetHeight));
  }, [anchor, close]);

  useLayoutEffect(() => {
    measure();
  }, [measure, saved]);

  useEffect(() => {
    let raf = 0;
    const onMove = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    window.addEventListener("scroll", onMove, { passive: true, capture: true });
    window.addEventListener("resize", onMove);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onMove, { capture: true });
      window.removeEventListener("resize", onMove);
    };
  }, [measure]);

  const offset = pos?.side === "left" ? 12 : pos?.side === "right" ? -12 : 0;
  const offsetY = pos?.side === "above" ? 12 : pos?.side === "below" ? -12 : 0;

  return (
    <motion.div
      ref={cardRef}
      id={`spec-${product.id}`}
      data-spec-card
      role="group"
      aria-label={`${product.brand} ${product.name}`}
      onPointerEnter={(e) => isMouse(e) && hotspots.cancelClose()}
      onPointerLeave={(e) => isMouse(e) && hotspots.hoverClose()}
      initial={{ opacity: 0, scale: 0.86, x: offset, y: offsetY, filter: "blur(6px)" }}
      animate={pos ? { opacity: 1, scale: 1, x: 0, y: 0, filter: "blur(0px)" } : undefined}
      exit={{ opacity: 0, scale: 0.92, filter: "blur(4px)", transition: { duration: 0.16 } }}
      transition={{ type: "spring", stiffness: 420, damping: 30 }}
      className="fixed z-[70] w-[min(312px,calc(100vw-24px))] rounded-[18px] border border-glass-edge bg-glass p-5 text-ink shadow-lift backdrop-blur-2xl backdrop-saturate-150"
      style={{
        top: pos?.top ?? -9999,
        left: pos?.left ?? -9999,
        transformOrigin: pos ? `${pos.originX}px ${pos.originY}px` : "center",
      }}
    >
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[13px] font-semibold tracking-tight">{product.brand}</p>
        <p className="font-mono text-[11px] text-muted">{product.category}</p>
      </div>
      {product.match === "similar" && (
        <p className="mt-2 inline-flex rounded-full border border-line px-2.5 py-0.5 font-mono text-[11px] text-muted">
          Similar pick
        </p>
      )}
      <h3 className="mt-1.5 font-serif text-[27px] leading-[1.02] tracking-[-0.015em]">{product.name}</h3>
      <p className="mt-3 text-[13.5px] leading-relaxed text-muted">{product.note}</p>
      <p className="mt-4 font-mono text-[22px] font-medium tracking-tight">{money(product.price)}</p>
      <ProvenanceTag provenance={product.retail?.provenance ?? ESTIMATE_PROVENANCE} className="mt-2" />
      {product.priceNote && (
        <p className="mt-1.5 font-mono text-[11px] leading-snug text-muted">{product.priceNote}</p>
      )}

      <div className="mt-4 grid gap-2">
        <motion.button
          type="button"
          onClick={() => toggleSaved(product.id)}
          whileTap={{ scale: 0.96 }}
          className={`relative flex h-11 items-center justify-center overflow-hidden rounded-full text-[14px] font-semibold transition-colors duration-200 ${
            saved
              ? "border border-accent bg-transparent text-accent"
              : "bg-accent text-[#F5F2EB] hover:brightness-110"
          }`}
        >
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={saved ? "saved" : "add"}
              initial={{ y: 18, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: -18, opacity: 0 }}
              transition={{ type: "spring", stiffness: 500, damping: 30 }}
            >
              {saved ? "✓ In My Room — remove" : "+ Add to My Room"}
            </motion.span>
          </AnimatePresence>
        </motion.button>
        <a
          href={product.href}
          target="_blank"
          rel="noopener noreferrer sponsored"
          className={`flex h-11 items-center justify-center rounded-full border ${product.retail ? "border-line" : "border-dashed border-muted"} text-[14px] font-medium transition-colors duration-200 hover:border-ink hover:bg-ink hover:text-canvas`}
        >
          {shopLabel(product)} ↗
        </a>
      </div>
    </motion.div>
  );
}
