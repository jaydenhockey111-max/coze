"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { CATALOG_INDEX, STYLES, type CatalogCategory, type CatalogItem, type Style } from "@/data/catalog";
import type { Swap } from "@/lib/budgetOptimizer";
import { money } from "@/lib/format";
import { BLUEPRINT_KEYS, decodeBlueprint, encodeBlueprint } from "@/lib/roomBlueprint";
import { catalogPhoto } from "@/lib/roomItems";
import {
  formatFeetInches,
  generateRoom,
  nextSeed,
  type Opening,
  type PlacedItem,
  type Wall,
} from "@/lib/roomEngine";
import { BudgetOptimizer } from "./BudgetOptimizer";
import { Photo } from "./Photo";
import { useRoom } from "./RoomProvider";

/* ───────────────────────────── Constants ───────────────────────────── */

const EASE = [0.22, 1, 0.36, 1] as const;
const SPRING = { type: "spring", stiffness: 420, damping: 32 } as const;

/** The drafting limits the user asked for: 6 to 24 ft, in 6-inch steps. */
const MIN_FT = 6;
const MAX_FT = 24;
const STEP_FT = 0.5;
const MAX_IN = MAX_FT * 12;

/** Wall thickness drawn outside the room line, inches. */
const T = 6;
/** Sheet margins around the 24 ft drafting limit, inches. */
const PAD_L = 46;
const PAD_T = 46;
const PAD_R = 22;
const PAD_B = 22;
const VB_X = -PAD_L;
const VB_Y = -PAD_T;
const VB_W = PAD_L + MAX_IN + PAD_R;
const VB_H = PAD_T + MAX_IN + PAD_B;

const DOOR_WIDTH = 32;
const WINDOW_WIDTH = 48;
/** Gap kept between a door and a window that share a wall. */
const FIXTURE_GAP = 6;
/** How deep the daylight beam reaches into the room. */
const DAYLIGHT_DEPTH = 84;

const BUDGET_OPTIONS = [
  { value: 600, label: "$600" },
  { value: 1800, label: "$1,800" },
  { value: 4000, label: "$4,000" },
  { value: 10000, label: "$10,000" },
] as const;

const CATEGORY_LABEL: Record<CatalogCategory, string> = {
  desk: "Desk",
  seating: "Seating",
  bed_sofa: "Bed or sofa",
  lighting: "Lighting",
  rug: "Rug",
  storage: "Storage",
  tech_decor: "Tech and decor",
};

const WALL_NAME: Record<Wall, string> = { north: "top", east: "right", south: "bottom", west: "left" };
const NEXT_WALL: Record<Wall, Wall> = { north: "east", east: "south", south: "west", west: "north" };

/* ───────────────────────────── Geometry ───────────────────────────── */

type Pt = { x: number; y: number };
interface Fixture {
  wall: Wall;
  /** Desired distance from the wall's start corner to the near edge, inches. */
  offset: number;
}

const snapFt = (ft: number) => Math.min(MAX_FT, Math.max(MIN_FT, Math.round(ft / STEP_FT) * STEP_FT));
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const wallLen = (wall: Wall, W: number, L: number) => (wall === "north" || wall === "south" ? W : L);

/** Wall-local (u along the wall from its start corner, v into the room) to plan inches. */
function wp(wall: Wall, u: number, v: number, W: number, L: number): Pt {
  switch (wall) {
    case "north":
      return { x: u, y: v };
    case "south":
      return { x: u, y: L - v };
    case "west":
      return { x: v, y: u };
    case "east":
      return { x: W - v, y: u };
  }
}

/** Axis-aligned box spanning two wall-local corners. */
function wallBox(wall: Wall, u1: number, v1: number, u2: number, v2: number, W: number, L: number) {
  const a = wp(wall, u1, v1, W, L);
  const b = wp(wall, u2, v2, W, L);
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

const poly = (pts: Pt[]) => pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");

/** Nearest wall to a point, and the position along it. */
function nearestWall(p: Pt, W: number, L: number): { wall: Wall; u: number } {
  const cx = clamp(p.x, 0, W);
  const cy = clamp(p.y, 0, L);
  const options: { wall: Wall; d: number; u: number }[] = [
    { wall: "north", d: Math.hypot(p.x - cx, p.y), u: p.x },
    { wall: "south", d: Math.hypot(p.x - cx, p.y - L), u: p.x },
    { wall: "west", d: Math.hypot(p.x, p.y - cy), u: p.y },
    { wall: "east", d: Math.hypot(p.x - W, p.y - cy), u: p.y },
  ];
  options.sort((a, b) => a.d - b.d);
  const best = options[0]!;
  return { wall: best.wall, u: best.u };
}

/**
 * Clamps a fixture onto its wall and, if it shares the wall with `other`,
 * slides it to the nearest free side. Returns null only when it cannot fit.
 */
function seat(f: Fixture, width: number, W: number, L: number, other?: Opening): Opening {
  const len = wallLen(f.wall, W, L);
  const w = Math.min(width, len);
  const max = len - w;
  const offset = clamp(Math.round(f.offset), 0, max);
  const base: Opening = { kind: "door", wall: f.wall, offsetInches: offset, widthInches: w };
  if (!other || other.wall !== f.wall) return base;
  const a0 = other.offsetInches - FIXTURE_GAP;
  const a1 = other.offsetInches + other.widthInches + FIXTURE_GAP;
  if (offset + w <= a0 || offset >= a1) return base;
  const before = a0 - w;
  const after = a1;
  const cands = [before, after].filter((c) => c >= 0 && c <= max);
  if (cands.length === 0) return base; // Wall too short for both: let them share it.
  cands.sort((p, q) => Math.abs(p - offset) - Math.abs(q - offset));
  return { ...base, offsetInches: cands[0]! };
}

/* ───────────────────────────── Thumbnails ───────────────────────────── */

const thumbUrl = (url: string) => url.replace("w=800&h=800", "w=160&h=160");

/** A product photo that turns into an editorial category badge if the image fails. */
function Thumb({ item, index }: { item: CatalogItem; index: number }) {
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLImageElement>(null);

  // An image that failed before hydration never fires onError, so check once on mount.
  useEffect(() => {
    const img = ref.current;
    if (img && img.complete && img.naturalWidth === 0) setFailed(true);
  }, []);

  if (failed) {
    return (
      <span
        data-thumb-fallback
        aria-hidden
        className="flex size-16 shrink-0 flex-col justify-between rounded-[3px] border border-line bg-surface p-1.5"
      >
        <span className="font-mono text-[9px] leading-none text-muted tabular-nums">No. {String(index).padStart(2, "0")}</span>
        <span className="font-serif text-[15px] leading-[0.9] tracking-[-0.02em] italic">{CATEGORY_LABEL[item.category]}</span>
      </span>
    );
  }
  return (
    <img
      ref={ref}
      src={thumbUrl(item.imageUrl)}
      alt=""
      width={64}
      height={64}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className="photo-warmth size-16 shrink-0 rounded-[3px] bg-surface object-cover"
    />
  );
}

/* ───────────────────────────── Controls ───────────────────────────── */

function Chips<T extends string | number>({
  group,
  label,
  options,
  value,
  onChange,
}: {
  group: string;
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div>
      <p className="mb-2.5 text-[12.5px] text-muted">{label}</p>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1">
        {options.map((o) => {
          const active = o.value === value;
          return (
            <button
              key={String(o.value)}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(o.value)}
              className={`relative h-9 rounded-full border px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors duration-200 ${
                active ? "border-transparent text-canvas" : "border-line text-muted hover:border-ink hover:text-ink"
              }`}
            >
              {active && (
                <motion.span
                  layoutId={`architect-${group}`}
                  className="absolute inset-0 rounded-full bg-ink"
                  transition={{ type: "spring", stiffness: 520, damping: 34 }}
                />
              )}
              <span className={`relative ${typeof o.value === "number" ? "font-mono text-[12.5px]" : ""}`}>{o.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ───────────────────────────── Plan pieces ───────────────────────────── */

type DragKind = "e" | "s" | "se" | "door" | "window";

function Furniture({
  p,
  n,
  lit,
  selected,
  saved,
  px,
  onHover,
  onSelect,
}: {
  p: PlacedItem;
  n: number;
  lit: boolean;
  selected: boolean;
  saved: boolean;
  px: (n: number) => number;
  onHover: (id: string | null) => void;
  onSelect: (id: string) => void;
}) {
  const { item } = p;
  const round = item.category === "lighting" || (item.category === "tech_decor" && item.mount === "floor");
  const rug = item.mount === "underlay";
  const surface = item.mount === "surface";
  const r = Math.min(p.w, p.h) / 2;
  const stroke = lit ? "stroke-accent" : rug ? "stroke-muted" : "stroke-ink";
  const fill = lit ? "fill-accent/15" : rug ? "fill-[url(#rug-hatch)]" : surface ? "fill-canvas" : "fill-surface";
  const small = px(1) > 0.7; // under ~1.4 px per inch, as on phones
  const tagR = px(surface || small ? 6.5 : 9);

  return (
    <motion.g
      data-placed={item.id}
      initial={{ opacity: 0, scale: 0.6 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.6 }}
      transition={SPRING}
      style={{ transformBox: "fill-box", transformOrigin: "center" }}
      onPointerEnter={(e) => e.pointerType === "mouse" && onHover(item.id)}
      onPointerLeave={(e) => e.pointerType === "mouse" && onHover(null)}
      onClick={() => onSelect(item.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(item.id);
        }
      }}
      onFocus={() => onHover(item.id)}
      onBlur={() => onHover(null)}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={`${n}. ${item.brand} ${item.name}, ${money(item.price)}${saved ? ", in My Room" : ""}. Open its card.`}
      className="cursor-pointer outline-none"
    >
      <title>{`${item.brand} ${item.name}, ${money(item.price)}`}</title>
      {round ? (
        <motion.circle
          initial={false}
          animate={{ cx: p.x + p.w / 2, cy: p.y + p.h / 2, r }}
          transition={SPRING}
          className={`${fill} ${stroke}`}
          strokeWidth={lit ? 1.6 : 1}
          vectorEffect="non-scaling-stroke"
        />
      ) : (
        <motion.rect
          initial={false}
          animate={{ x: p.x, y: p.y, width: p.w, height: p.h }}
          transition={SPRING}
          rx={rug ? 0 : 1.5}
          className={`${fill} ${stroke}`}
          strokeWidth={lit ? 1.6 : surface ? 0.75 : 1}
          strokeDasharray={rug ? "4 3" : undefined}
          vectorEffect="non-scaling-stroke"
        />
      )}
      {/* Front edge: the side that faces into the room. */}
      {p.wall && !rug && !round && (
        <motion.path
          initial={false}
          animate={{ d: frontEdge(p) }}
          transition={SPRING}
          className={stroke}
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          fill="none"
        />
      )}
      <motion.g initial={false} animate={{ x: p.x + p.w / 2, y: p.y + p.h / 2 }} transition={SPRING}>
        {selected && (
          <circle r={tagR + px(4)} className="fill-none stroke-accent" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        )}
        <circle r={tagR} className={lit || selected ? "fill-accent" : "fill-ink"} />
        <text
          textAnchor="middle"
          dominantBaseline="central"
          className="fill-canvas font-mono"
          style={{ fontSize: px(surface || small ? 8 : 10) }}
        >
          {saved ? "✓" : n}
        </text>
      </motion.g>
    </motion.g>
  );
}

function frontEdge(p: PlacedItem): string {
  const i = 2;
  switch (p.wall) {
    case "north":
      return `M ${p.x + i} ${p.y + p.h - i} L ${p.x + p.w - i} ${p.y + p.h - i}`;
    case "south":
      return `M ${p.x + i} ${p.y + i} L ${p.x + p.w - i} ${p.y + i}`;
    case "west":
      return `M ${p.x + p.w - i} ${p.y + i} L ${p.x + p.w - i} ${p.y + p.h - i}`;
    case "east":
      return `M ${p.x + i} ${p.y + i} L ${p.x + i} ${p.y + p.h - i}`;
    default:
      return "";
  }
}

/** Architectural dimension line with slash ticks and a boxed callout. */
function Dimension({
  from,
  to,
  label,
  vertical,
  active,
  px,
}: {
  from: Pt;
  to: Pt;
  label: string;
  vertical?: boolean;
  active: boolean;
  px: (n: number) => number;
}) {
  const t = px(5);
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const fs = px(11);
  const boxW = label.length * fs * 0.62 + px(10);
  const boxH = fs + px(8);
  const tone = active ? "stroke-accent" : "stroke-ink";
  return (
    <g>
      <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} className={tone} strokeWidth={0.75} vectorEffect="non-scaling-stroke" />
      {[from, to].map((p, i) => (
        <line
          key={i}
          x1={p.x - t}
          y1={p.y + t}
          x2={p.x + t}
          y2={p.y - t}
          className={tone}
          strokeWidth={1.4}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      <g transform={`translate(${mid.x} ${mid.y}) rotate(${vertical ? -90 : 0})`}>
        <rect x={-boxW / 2} y={-boxH / 2} width={boxW} height={boxH} className="fill-canvas" />
        <text
          textAnchor="middle"
          dominantBaseline="central"
          className={`font-mono tabular-nums ${active ? "fill-accent" : "fill-ink"}`}
          style={{ fontSize: fs }}
        >
          {label}
        </text>
      </g>
    </g>
  );
}

/* ───────────────────────────── Main ───────────────────────────── */

export function RoomArchitect() {
  const uid = useId().replace(/:/g, "");
  const [widthFt, setWidthFt] = useState(12);
  const [lengthFt, setLengthFt] = useState(14.5);
  const [door, setDoor] = useState<Fixture>({ wall: "south", offset: 18 });
  const [win, setWin] = useState<Fixture>({ wall: "north", offset: 50 });
  const [style, setStyle] = useState<Style | "Any">("Any");
  const [budget, setBudget] = useState<number>(1800);
  const [seed, setSeed] = useState(0);
  const [hover, setHover] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  /** Exact pieces to place (from the optimizer or a shared link). Null lets the engine choose. */
  const [pinned, setPinned] = useState<string[] | null>(null);
  const [fromLink, setFromLink] = useState(false);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const room = useRoom();
  const sectionRef = useRef<HTMLElement>(null);
  const [drag, setDrag] = useState<DragKind | null>(null);
  const [scale, setScale] = useState(2);
  const svgRef = useRef<SVGSVGElement>(null);
  const pointerRef = useRef<number | null>(null);

  const W = Math.round(widthFt * 12);
  const L = Math.round(lengthFt * 12);

  // Px per plan inch, so strokes, text and hit targets stay a constant screen size.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const measure = () => {
      // The sheet can letterbox under max-height, so read the real scale off the CTM.
      const r = svg.getBoundingClientRect();
      const s = Math.min(r.width / VB_W, r.height / VB_H);
      if (s > 0) setScale(s);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(svg);
    return () => ro.disconnect();
  }, []);
  const px = useCallback((n: number) => n / scale, [scale]);

  const openings = useMemo(() => {
    const d: Opening = { ...seat(door, DOOR_WIDTH, W, L), kind: "door", swing: "in" };
    const w: Opening = { ...seat(win, WINDOW_WIDTH, W, L, d), kind: "window" };
    return { door: d, window: w };
  }, [door, win, W, L]);

  const layout = useMemo(
    () =>
      generateRoom({
        widthFt,
        lengthFt,
        openings: [openings.door, openings.window],
        style,
        budget,
        seed,
        exactIds: pinned ?? undefined,
      }),
    [widthFt, lengthFt, openings, style, budget, seed, pinned],
  );

  /* ── Shared blueprint links ── */

  // Open a ?w=&l=&style=&items= link exactly as it was sent, then tidy the address bar.
  useEffect(() => {
    const bp = decodeBlueprint(window.location.search);
    if (!bp) return;
    const w = snapFt(bp.widthFt ?? 12);
    const l = snapFt(bp.lengthFt ?? 14.5);
    const st = bp.style ?? "Any";
    const budgetOpt = BUDGET_OPTIONS.find((o) => o.value >= (bp.budget ?? 1800)) ?? BUDGET_OPTIONS[BUDGET_OPTIONS.length - 1]!;
    const sd = bp.seed ?? 0;
    const d = bp.door ?? { wall: "south" as const, offset: 18 };
    const wn = bp.win ?? { wall: "north" as const, offset: 50 };
    setWidthFt(w);
    setLengthFt(l);
    setDoor(d);
    setWin(wn);
    setStyle(st);
    setBudget(budgetOpt.value);
    setSeed(sd);
    if (bp.items) {
      // If the engine would pick the same pieces anyway, let it; otherwise place the list exactly.
      const Wi = Math.round(w * 12);
      const Li = Math.round(l * 12);
      const dO: Opening = { ...seat(d, DOOR_WIDTH, Wi, Li), kind: "door", swing: "in" };
      const wO: Opening = { ...seat(wn, WINDOW_WIDTH, Wi, Li, dO), kind: "window" };
      const base = generateRoom({ widthFt: w, lengthFt: l, openings: [dO, wO], style: st, budget: budgetOpt.value, seed: sd });
      const same = base.placed.map((p) => p.item.id).join(",") === bp.items.join(",");
      setPinned(same ? null : bp.items);
    }
    setFromLink(true);
    const params = new URLSearchParams(window.location.search);
    BLUEPRINT_KEYS.forEach((k) => params.delete(k));
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}#architect`);
    window.setTimeout(() => document.getElementById("architect")?.scrollIntoView({ behavior: "smooth" }), 400);
  }, []);

  const placedIds = layout.placed.map((p) => p.item.id);

  const roomLink = () => {
    const params = encodeBlueprint({
      widthFt,
      lengthFt,
      door: { wall: openings.door.wall, offset: openings.door.offsetInches },
      win: { wall: openings.window.wall, offset: openings.window.offsetInches },
      style,
      budget,
      items: placedIds,
      seed,
    });
    return `${window.location.origin}${window.location.pathname}?${params.toString()}#architect`;
  };

  const copyRoomLink = async () => {
    try {
      await navigator.clipboard.writeText(roomLink());
      setCopied("copied");
    } catch {
      setCopied("failed");
    }
  };

  useEffect(() => {
    if (copied === "idle") return;
    const t = window.setTimeout(() => setCopied("idle"), 2400);
    return () => window.clearTimeout(t);
  }, [copied]);

  /* ── Choosing pieces ── */

  const changeStyle = (s: Style | "Any") => {
    setStyle(s);
    setPinned(null);
  };
  const changeBudget = (b: number) => {
    setBudget(b);
    setPinned(null);
  };
  const applySwaps = (swaps: Swap[]) => {
    const map = new Map(swaps.map((s) => [s.from.id, s.to.id]));
    setPinned(placedIds.map((id) => map.get(id) ?? id));
    // Pieces already in My Room follow their cheaper stand-ins.
    swaps.forEach((s) => room.isSaved(s.from.id) && room.replace(s.from.id, s.to.id));
    if (selected && map.has(selected)) setSelected(map.get(selected) ?? null);
  };

  const allSaved = placedIds.length > 0 && placedIds.every((id) => room.isSaved(id));
  const unsavedCount = placedIds.filter((id) => !room.isSaved(id)).length;
  const selectedItem = selected ? CATALOG_INDEX[selected] : undefined;
  const selectedIndex = selected ? placedIds.indexOf(selected) : -1;

  // The card belongs to a piece on the plan: drop it when the piece leaves.
  useEffect(() => {
    if (selected && !placedIds.includes(selected)) setSelected(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  // Escape closes the card; so does scrolling the architect out of view.
  useEffect(() => {
    if (!selected) return;
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && setSelected(null);
    window.addEventListener("keydown", onKey);
    const el = sectionRef.current;
    const io = el
      ? new IntersectionObserver(([entry]) => entry && !entry.isIntersecting && setSelected(null))
      : null;
    if (el && io) io.observe(el);
    return () => {
      window.removeEventListener("keydown", onKey);
      io?.disconnect();
    };
  }, [selected]);

  /* ── Pointer dragging ── */

  const toPlan = (e: ReactPointerEvent): Pt | null => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return { x: pt.x, y: pt.y };
  };

  const grab = (kind: DragKind) => (e: ReactPointerEvent<SVGElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic or already-ended pointers cannot be captured; moves still arrive while over the handle.
    }
    pointerRef.current = e.pointerId;
    setDrag(kind);
  };

  const move = (kind: DragKind) => (e: ReactPointerEvent<SVGElement>) => {
    if (drag !== kind || pointerRef.current !== e.pointerId) return;
    const p = toPlan(e);
    if (!p) return;
    if (kind === "e" || kind === "se") setWidthFt(snapFt(p.x / 12));
    if (kind === "s" || kind === "se") setLengthFt(snapFt(p.y / 12));
    if (kind === "door" || kind === "window") {
      const { wall, u } = nearestWall(p, W, L);
      const width = kind === "door" ? DOOR_WIDTH : WINDOW_WIDTH;
      const desired: Fixture = { wall, offset: Math.round((u - width / 2) / 3) * 3 };
      if (kind === "door") {
        const seated = seat(desired, width, W, L, openings.window);
        setDoor({ wall, offset: seated.offsetInches });
      } else {
        const seated = seat(desired, width, W, L, openings.door);
        setWin({ wall, offset: seated.offsetInches });
      }
    }
  };

  const release = (e: ReactPointerEvent<SVGElement>) => {
    if (pointerRef.current !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    pointerRef.current = null;
    setDrag(null);
  };

  const handlers = (kind: DragKind) => ({
    onPointerDown: grab(kind),
    onPointerMove: move(kind),
    onPointerUp: release,
    onPointerCancel: release,
    onLostPointerCapture: (e: ReactPointerEvent<SVGElement>) => {
      if (pointerRef.current !== e.pointerId) return;
      pointerRef.current = null;
      setDrag((d) => (d === kind ? null : d));
    },
  });

  /* ── Keyboard equivalents ── */

  const sizeKeys = (kind: "e" | "s" | "se") => (e: KeyboardEvent) => {
    const dx = e.key === "ArrowRight" ? STEP_FT : e.key === "ArrowLeft" ? -STEP_FT : 0;
    const dy = e.key === "ArrowDown" ? STEP_FT : e.key === "ArrowUp" ? -STEP_FT : 0;
    if (!dx && !dy) return;
    e.preventDefault();
    if (kind === "e") setWidthFt((w) => snapFt(w + (dx || -dy)));
    if (kind === "s") setLengthFt((l) => snapFt(l + (dy || -dx)));
    if (kind === "se") {
      if (dx) setWidthFt((w) => snapFt(w + dx));
      if (dy) setLengthFt((l) => snapFt(l + dy));
    }
  };

  const fixtureKeys = (kind: "door" | "window") => (e: KeyboardEvent) => {
    const current = kind === "door" ? openings.door : openings.window;
    const other = kind === "door" ? openings.window : openings.door;
    const set = kind === "door" ? setDoor : setWin;
    let next: Fixture | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = { wall: current.wall, offset: current.offsetInches + 6 };
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = { wall: current.wall, offset: current.offsetInches - 6 };
    if (e.key === "Enter" || e.key === " ") next = { wall: NEXT_WALL[current.wall], offset: current.offsetInches };
    if (!next) return;
    e.preventDefault();
    const seated = seat(next, current.widthInches, W, L, other);
    set({ wall: next.wall, offset: seated.offsetInches });
  };

  /* ── Drawing helpers ── */

  const minor = scale * 6 >= 9 ? 6 : 12;
  const majorEvery = minor === 6 ? 12 : 48;
  const gridLines = useMemo(() => {
    const xs: { v: number; major: boolean }[] = [];
    const ys: { v: number; major: boolean }[] = [];
    for (let v = minor; v < W; v += minor) xs.push({ v, major: v % majorEvery === 0 });
    for (let v = minor; v < L; v += minor) ys.push({ v, major: v % majorEvery === 0 });
    return { xs, ys };
  }, [W, L, minor, majorEvery]);

  const walls = useMemo(() => {
    const rects: { key: string; x: number; y: number; w: number; h: number }[] = [];
    (["north", "east", "south", "west"] as const).forEach((wall) => {
      const len = wallLen(wall, W, L);
      const horizontal = wall === "north" || wall === "south";
      const start = horizontal ? -T : 0;
      const end = horizontal ? len + T : len;
      const gaps = [openings.door, openings.window]
        .filter((o) => o.wall === wall)
        .map((o) => [o.offsetInches, o.offsetInches + o.widthInches] as const)
        .sort((a, b) => a[0] - b[0]);
      let cursor = start;
      gaps.forEach(([a, b], i) => {
        if (a > cursor) rects.push({ key: `${wall}-${i}`, ...wallBox(wall, cursor, -T, a, 0, W, L) });
        cursor = Math.max(cursor, b);
      });
      if (end > cursor) rects.push({ key: `${wall}-end`, ...wallBox(wall, cursor, -T, end, 0, W, L) });
    });
    return rects;
  }, [W, L, openings]);

  const doorDraw = useMemo(() => {
    const o = openings.door;
    const w = o.widthInches;
    const hinge = wp(o.wall, o.offsetInches, 0, W, L);
    const arc: Pt[] = [];
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * (Math.PI / 2);
      arc.push(wp(o.wall, o.offsetInches + w * Math.sin(a), w * Math.cos(a), W, L));
    }
    const leafEnd = wp(o.wall, o.offsetInches, w, W, L);
    const hit = wallBox(o.wall, o.offsetInches - 4, -T - 10, o.offsetInches + w + 4, w, W, L);
    return { hinge, arc, leafEnd, hit, mid: wp(o.wall, o.offsetInches + w / 2, w * 0.45, W, L) };
  }, [openings.door, W, L]);

  const windowDraw = useMemo(() => {
    const o = openings.window;
    const u0 = o.offsetInches;
    const u1 = u0 + o.widthInches;
    const frame = wallBox(o.wall, u0, -T, u1, 0, W, L);
    const glassA = [wp(o.wall, u0, -T * 0.66, W, L), wp(o.wall, u1, -T * 0.66, W, L)];
    const glassB = [wp(o.wall, u0, -T * 0.33, W, L), wp(o.wall, u1, -T * 0.33, W, L)];
    const spread = 18;
    const beam = [
      wp(o.wall, u0, 0, W, L),
      wp(o.wall, u1, 0, W, L),
      wp(o.wall, u1 + spread, DAYLIGHT_DEPTH, W, L),
      wp(o.wall, u0 - spread, DAYLIGHT_DEPTH, W, L),
    ];
    const g0 = wp(o.wall, (u0 + u1) / 2, 0, W, L);
    const g1 = wp(o.wall, (u0 + u1) / 2, DAYLIGHT_DEPTH, W, L);
    const hit = wallBox(o.wall, u0 - 4, -T - 12, u1 + 4, 16, W, L);
    return { frame, glassA, glassB, beam, g0, g1, hit };
  }, [openings.window, W, L]);

  const dims = `${formatFeetInches(W)} × ${formatFeetInches(L)}`;
  const hitPx = px(44);
  const edgeHit = px(28);
  const fixtureTag = (o: Opening) => `${formatFeetInches(o.offsetInches)} from corner`;

  const doorLabel = `Door on the ${WALL_NAME[openings.door.wall]} wall, ${formatFeetInches(openings.door.offsetInches)} from its corner. Drag to move, or use arrow keys to slide and Enter to move to the next wall.`;
  const windowLabel = `Window on the ${WALL_NAME[openings.window.wall]} wall, ${formatFeetInches(openings.window.offsetInches)} from its corner. Drag to move, or use arrow keys to slide and Enter to move to the next wall.`;

  const skippedNotes = layout.skipped
    .filter((s, i, all) => all.findIndex((x) => x.category === s.category) === i)
    .filter((s) => !layout.placed.some((p) => p.item.category === s.category))
    .map((s) => {
      const cat = CATEGORY_LABEL[s.category].toLowerCase();
      switch (s.reason) {
        case "budget":
          return `No ${cat} fits what is left of the budget.`;
        case "space":
          return `No wall has room for a ${cat} at this size.`;
        case "style":
          return `${style} has no ${cat} in the catalog yet.`;
        case "no_surface":
          return `Nothing to stand a ${cat} on.`;
      }
    });

  return (
    <section
      ref={sectionRef}
      id="architect"
      aria-labelledby="architect-title"
      className="relative mx-auto max-w-[1440px] scroll-mt-20 px-4 pb-28 sm:px-8 lg:pb-36"
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-10 border-t border-line pt-10 lg:grid-cols-12 lg:gap-12 lg:pt-14">
        {/* Copy and controls */}
        <div className="flex flex-col lg:col-span-4 lg:pt-2">
          <p className="font-mono text-[12px] text-muted">Room architect / Plate 02</p>
          <motion.h2
            id="architect-title"
            className="mt-4 font-serif text-[clamp(3.2rem,6.4vw,6rem)] leading-[0.88] tracking-[-0.04em]"
            initial={{ opacity: 0, y: 30 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-10% 0px" }}
            transition={{ duration: 0.9, ease: EASE }}
          >
            Draw your room, <em className="italic">we&rsquo;ll furnish it</em>
          </motion.h2>
          <p className="mt-6 max-w-[40ch] font-serif text-[22px] leading-[1.4] tracking-[-0.005em]">
            Pull the walls until they match yours. Slide the door and the window to where they really are. The plan
            refurnishes itself as you go, and nothing lands in a door swing.
          </p>

          <div className="mt-8 flex items-baseline gap-3 border-y border-line py-4">
            <span className="text-[12.5px] text-muted">Floor</span>
            <span aria-live="polite" className="font-mono text-[22px] tracking-[-0.02em] tabular-nums">
              {dims}
            </span>
            <span className="ml-auto font-mono text-[12px] text-muted tabular-nums">
              {Math.round((W * L) / 144)} sq ft
            </span>
          </div>

          <div className="mt-7 flex flex-col gap-6">
            <Chips
              group="style"
              label="Style"
              options={[{ value: "Any" as const, label: "Any" }, ...STYLES.map((s) => ({ value: s, label: s }))]}
              value={style}
              onChange={changeStyle}
            />
            <Chips group="budget" label="Budget ceiling" options={BUDGET_OPTIONS} value={budget} onChange={changeBudget} />
          </div>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <motion.button
              type="button"
              onClick={() => {
                setSeed((s) => nextSeed(s));
                setPinned(null);
              }}
              whileTap={{ scale: 0.95 }}
              className="group flex h-11 items-center gap-2 rounded-full bg-ink px-5 text-[13.5px] font-semibold text-canvas transition-transform duration-200 hover:-translate-y-px"
            >
              Shuffle Variation
              <motion.span
                key={seed}
                aria-hidden
                initial={{ rotate: -180 }}
                animate={{ rotate: 0 }}
                transition={{ type: "spring", stiffness: 380, damping: 22 }}
                className="inline-block text-[16px] leading-none"
              >
                ↻
              </motion.span>
            </motion.button>
            {(seed !== 0 || pinned) && (
              <button
                type="button"
                onClick={() => {
                  setSeed(0);
                  setPinned(null);
                }}
                className="h-11 rounded-full border border-line px-4 text-[13px] text-muted transition-colors duration-200 hover:border-ink hover:text-ink"
              >
                Back to the editor&rsquo;s pick
              </button>
            )}
          </div>
          <p className="mt-4 max-w-[44ch] text-[13px] leading-[1.65] text-muted">
            Drag the square handles on the right and bottom walls, or the corner, in 6-inch steps from 6 to 24 ft.
            Drag the door or window onto any wall. Keyboard: Tab to a handle, then use the arrow keys.
          </p>
        </div>

        {/* Drafting sheet */}
        <div className="lg:col-span-8">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-10% 0px" }}
            transition={{ duration: 1, ease: EASE }}
            className="relative rounded-[3px] border border-line bg-canvas"
          >
            <div className="flex items-baseline justify-between gap-4 border-b border-line px-4 py-2.5 font-mono text-[11px] text-muted sm:px-5">
              <span>Plan view · 1 square = {minor === 6 ? "6″" : "1′"}</span>
              <span className="tabular-nums">
                {layout.placed.length} pieces · {money(layout.total)}
              </span>
            </div>
            <svg
              ref={svgRef}
              data-architect-plan
              viewBox={`${VB_X} ${VB_Y} ${VB_W} ${VB_H}`}
              className={`mx-auto block aspect-square max-h-[calc(100svh-150px)] w-full select-none ${drag ? (drag === "e" ? "cursor-ew-resize" : drag === "s" ? "cursor-ns-resize" : drag === "se" ? "cursor-nwse-resize" : "cursor-grabbing") : ""}`}
              role="group"
              aria-label={`Floor plan, ${dims}, with ${layout.placed.length} pieces of furniture`}
            >
              <defs>
                <pattern id={`dots-${uid}`} width={12} height={12} patternUnits="userSpaceOnUse">
                  <circle cx={0} cy={0} r={px(1)} className="fill-muted" opacity={0.35} />
                </pattern>
                <pattern id="rug-hatch" width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <line x1={0} y1={0} x2={0} y2={6} className="stroke-muted" strokeWidth={0.6} vectorEffect="non-scaling-stroke" opacity={0.5} />
                </pattern>
                <clipPath id={`room-${uid}`}>
                  <rect x={0} y={0} width={W} height={L} />
                </clipPath>
                <linearGradient
                  id={`daylight-${uid}`}
                  gradientUnits="userSpaceOnUse"
                  x1={windowDraw.g0.x}
                  y1={windowDraw.g0.y}
                  x2={windowDraw.g1.x}
                  y2={windowDraw.g1.y}
                >
                  <stop offset="0" style={{ stopColor: "var(--daylight)", stopOpacity: 1 }} />
                  <stop offset="1" style={{ stopColor: "var(--daylight)", stopOpacity: 0 }} />
                </linearGradient>
              </defs>

              {/* Drafting paper: the 24 ft limit as a dotted field. */}
              <rect x={0} y={0} width={MAX_IN} height={MAX_IN} fill={`url(#dots-${uid})`} />
              <rect
                x={0}
                y={0}
                width={MAX_IN}
                height={MAX_IN}
                fill="none"
                className="stroke-line"
                strokeDasharray="6 5"
                vectorEffect="non-scaling-stroke"
              />
              <text
                x={MAX_IN}
                y={MAX_IN + px(14)}
                textAnchor="end"
                className="fill-muted font-mono"
                style={{ fontSize: px(10) }}
              >
                24′ limit
              </text>

              {/* Floor */}
              <rect x={0} y={0} width={W} height={L} className="fill-canvas" />
              <g clipPath={`url(#room-${uid})`}>
                {gridLines.xs.map((g) => (
                  <line
                    key={`x${g.v}`}
                    x1={g.v}
                    y1={0}
                    x2={g.v}
                    y2={L}
                    className="stroke-line"
                    strokeWidth={g.major ? 1 : 0.5}
                    opacity={g.major ? 1 : 0.7}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {gridLines.ys.map((g) => (
                  <line
                    key={`y${g.v}`}
                    x1={0}
                    y1={g.v}
                    x2={W}
                    y2={g.v}
                    className="stroke-line"
                    strokeWidth={g.major ? 1 : 0.5}
                    opacity={g.major ? 1 : 0.7}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {/* Daylight beam */}
                <motion.polygon
                  initial={false}
                  animate={{ points: poly(windowDraw.beam) }}
                  transition={{ duration: 0.18 }}
                  fill={`url(#daylight-${uid})`}
                />
                {/* Door swing clearance */}
                <polygon
                  points={poly([doorDraw.hinge, ...doorDraw.arc])}
                  className="fill-ink"
                  opacity={0.05}
                />
              </g>

              {/* Furniture */}
              <AnimatePresence>
                {[...layout.placed]
                  .map((p, i) => ({ p, n: i + 1 }))
                  .sort((a, b) => order(a.p) - order(b.p))
                  .map(({ p, n }) => (
                    <Furniture
                      key={p.item.id}
                      p={p}
                      n={n}
                      lit={hover === p.item.id}
                      selected={selected === p.item.id}
                      saved={room.isSaved(p.item.id)}
                      px={px}
                      onHover={setHover}
                      onSelect={(id) => setSelected((cur) => (cur === id ? null : id))}
                    />
                  ))}
              </AnimatePresence>

              {/* Walls (poché) */}
              {walls.map((r) => (
                <rect key={r.key} x={r.x} y={r.y} width={r.w} height={r.h} className="fill-ink" />
              ))}

              {/* Window */}
              <g>
                <rect
                  x={windowDraw.frame.x}
                  y={windowDraw.frame.y}
                  width={windowDraw.frame.w}
                  height={windowDraw.frame.h}
                  className={`fill-canvas ${drag === "window" ? "stroke-accent" : "stroke-ink"}`}
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
                {[windowDraw.glassA, windowDraw.glassB].map((g, i) => (
                  <line
                    key={i}
                    x1={g[0]!.x}
                    y1={g[0]!.y}
                    x2={g[1]!.x}
                    y2={g[1]!.y}
                    className={drag === "window" ? "stroke-accent" : "stroke-ink"}
                    strokeWidth={0.75}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </g>

              {/* Door */}
              <g>
                <polyline
                  points={poly(doorDraw.arc)}
                  fill="none"
                  className={drag === "door" ? "stroke-accent" : "stroke-ink"}
                  strokeWidth={0.75}
                  strokeDasharray="3 3"
                  vectorEffect="non-scaling-stroke"
                />
                <line
                  x1={doorDraw.hinge.x}
                  y1={doorDraw.hinge.y}
                  x2={doorDraw.leafEnd.x}
                  y2={doorDraw.leafEnd.y}
                  className={drag === "door" ? "stroke-accent" : "stroke-ink"}
                  strokeWidth={2.25}
                  vectorEffect="non-scaling-stroke"
                />
              </g>

              {/* Dimension lines */}
              <Dimension
                from={{ x: 0, y: -T - 22 }}
                to={{ x: W, y: -T - 22 }}
                label={formatFeetInches(W)}
                active={drag === "e" || drag === "se"}
                px={px}
              />
              <Dimension
                from={{ x: -T - 22, y: 0 }}
                to={{ x: -T - 22, y: L }}
                label={formatFeetInches(L)}
                vertical
                active={drag === "s" || drag === "se"}
                px={px}
              />
              {/* Extension lines */}
              {[
                [0, -T - 2, 0, -T - 28],
                [W, -T - 2, W, -T - 28],
                [-T - 2, 0, -T - 28, 0],
                [-T - 2, L, -T - 28, L],
              ].map(([x1, y1, x2, y2], i) => (
                <line
                  key={i}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  className="stroke-muted"
                  strokeWidth={0.5}
                  vectorEffect="non-scaling-stroke"
                />
              ))}

              {/* Wall handles */}
              <g>
                <rect
                  data-handle="e"
                  role="slider"
                  tabIndex={0}
                  aria-label="Room width, right wall"
                  aria-valuemin={MIN_FT}
                  aria-valuemax={MAX_FT}
                  aria-valuenow={widthFt}
                  aria-valuetext={formatFeetInches(W)}
                  x={W - edgeHit / 2}
                  y={hitPx / 2}
                  width={edgeHit}
                  height={Math.max(0, L - hitPx)}
                  fill="transparent"
                  className="cursor-ew-resize"
                  style={{ touchAction: "none" }}
                  onKeyDown={sizeKeys("e")}
                  {...handlers("e")}
                />
                <rect
                  pointerEvents="none"
                  x={W + T / 2 - px(5)}
                  y={L / 2 - px(14)}
                  width={px(10)}
                  height={px(28)}
                  className={drag === "e" ? "fill-accent" : "fill-canvas stroke-ink"}
                  strokeWidth={1.25}
                  vectorEffect="non-scaling-stroke"
                />
              </g>
              <g>
                <rect
                  data-handle="s"
                  role="slider"
                  tabIndex={0}
                  aria-label="Room length, bottom wall"
                  aria-valuemin={MIN_FT}
                  aria-valuemax={MAX_FT}
                  aria-valuenow={lengthFt}
                  aria-valuetext={formatFeetInches(L)}
                  x={hitPx / 2}
                  y={L - edgeHit / 2}
                  width={Math.max(0, W - hitPx)}
                  height={edgeHit}
                  fill="transparent"
                  className="cursor-ns-resize"
                  style={{ touchAction: "none" }}
                  onKeyDown={sizeKeys("s")}
                  {...handlers("s")}
                />
                <rect
                  pointerEvents="none"
                  x={W / 2 - px(14)}
                  y={L + T / 2 - px(5)}
                  width={px(28)}
                  height={px(10)}
                  className={drag === "s" ? "fill-accent" : "fill-canvas stroke-ink"}
                  strokeWidth={1.25}
                  vectorEffect="non-scaling-stroke"
                />
              </g>
              {/* Fixture hit areas, above the wall strips, below the corner */}
              <rect
                data-handle="door"
                role="button"
                tabIndex={0}
                aria-label={doorLabel}
                x={doorDraw.hit.x}
                y={doorDraw.hit.y}
                width={doorDraw.hit.w}
                height={doorDraw.hit.h}
                fill="transparent"
                className={drag === "door" ? "cursor-grabbing" : "cursor-grab"}
                style={{ touchAction: "none" }}
                onKeyDown={fixtureKeys("door")}
                {...handlers("door")}
              />
              <rect
                data-handle="window"
                role="button"
                tabIndex={0}
                aria-label={windowLabel}
                x={windowDraw.hit.x}
                y={windowDraw.hit.y}
                width={windowDraw.hit.w}
                height={windowDraw.hit.h}
                fill="transparent"
                className={drag === "window" ? "cursor-grabbing" : "cursor-grab"}
                style={{ touchAction: "none" }}
                onKeyDown={fixtureKeys("window")}
                {...handlers("window")}
              />

              <g>
                <rect
                  data-handle="se"
                  role="button"
                  tabIndex={0}
                  aria-label={`Room corner, ${dims}. Arrow keys resize width and length.`}
                  x={W - hitPx / 2}
                  y={L - hitPx / 2}
                  width={hitPx}
                  height={hitPx}
                  fill="transparent"
                  className="cursor-nwse-resize"
                  style={{ touchAction: "none" }}
                  onKeyDown={sizeKeys("se")}
                  {...handlers("se")}
                />
                <rect
                  pointerEvents="none"
                  x={W + T / 2 - px(7)}
                  y={L + T / 2 - px(7)}
                  width={px(14)}
                  height={px(14)}
                  className={drag === "se" ? "fill-accent" : "fill-ink stroke-canvas"}
                  strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke"
                />
              </g>

              {/* Live drag callout */}
              <AnimatePresence>
                {drag && (
                  <motion.g
                    key="callout"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    pointerEvents="none"
                  >
                    {(() => {
                      const text =
                        drag === "door"
                          ? `Door · ${fixtureTag(openings.door)}`
                          : drag === "window"
                            ? `Window · ${fixtureTag(openings.window)}`
                            : dims;
                      const anchor =
                        drag === "door"
                          ? doorDraw.mid
                          : drag === "window"
                            ? wp(openings.window.wall, openings.window.offsetInches + openings.window.widthInches / 2, 30, W, L)
                            : { x: Math.min(W, MAX_IN - px(90)), y: Math.min(L, MAX_IN) + px(30) };
                      const fs = px(11.5);
                      const bw = text.length * fs * 0.62 + px(16);
                      const bh = fs + px(12);
                      const x = clamp(anchor.x - bw / 2, VB_X + px(4), VB_X + VB_W - bw - px(4));
                      const y = clamp(anchor.y - bh / 2, VB_Y + px(4), VB_Y + VB_H - bh - px(4));
                      return (
                        <g>
                          <rect x={x} y={y} width={bw} height={bh} rx={bh / 2} className="fill-ink" />
                          <text
                            x={x + bw / 2}
                            y={y + bh / 2}
                            textAnchor="middle"
                            dominantBaseline="central"
                            className="fill-canvas font-mono tabular-nums"
                            style={{ fontSize: fs }}
                          >
                            {text}
                          </text>
                        </g>
                      );
                    })()}
                  </motion.g>
                )}
              </AnimatePresence>
            </svg>
          </motion.div>
        </div>
      </div>

      {/* Placed pieces */}
      <div className="mt-14 grid grid-cols-[minmax(0,1fr)] gap-10 lg:mt-20 lg:grid-cols-12 lg:gap-12">
        <div className="lg:col-span-4">
          <h3 className="font-serif text-[clamp(2.2rem,3.6vw,3.2rem)] leading-[0.92] tracking-[-0.03em]">
            On the plan
          </h3>
          {fromLink && (
            <p className="mt-3 font-mono text-[12px] text-muted">Opened from a shared room link.</p>
          )}
          <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 font-mono text-[13px] tabular-nums">
            <dt className="text-muted">Total</dt>
            <dd className="text-right text-[18px]">{money(layout.total)}</dd>
            <dt className="text-muted">Ceiling</dt>
            <dd className="text-right">{money(layout.budget)}</dd>
            <dt className="text-muted">Left over</dt>
            <dd className="text-right">{money(layout.remaining)}</dd>
          </dl>
          {skippedNotes.length > 0 && (
            <ul className="mt-6 flex flex-col gap-1.5 border-t border-line pt-4 text-[13px] leading-[1.5] text-muted">
              {skippedNotes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}

          <div className="mt-7 grid gap-2">
            <motion.button
              type="button"
              data-add-room
              disabled={placedIds.length === 0}
              onClick={() => (allSaved ? room.setDrawerOpen(true) : room.addMany(placedIds))}
              whileTap={{ scale: 0.97 }}
              className={`relative flex h-12 items-center justify-center overflow-hidden rounded-full px-5 text-[14px] font-semibold transition-colors duration-200 disabled:opacity-40 ${
                allSaved ? "border border-accent text-accent" : "bg-accent text-[#F5F2EB] hover:brightness-110"
              }`}
            >
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={allSaved ? "in" : `add-${unsavedCount}`}
                  initial={{ y: 18, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: -18, opacity: 0 }}
                  transition={{ type: "spring", stiffness: 500, damping: 30 }}
                >
                  {allSaved ? "✓ Entire room in My Room — open it" : "Add Entire Room to My Room"}
                  {!allSaved && (
                    <span className="ml-2 font-mono text-[12px] font-normal opacity-80 tabular-nums">
                      {unsavedCount === placedIds.length ? placedIds.length : `+${unsavedCount}`}
                    </span>
                  )}
                </motion.span>
              </AnimatePresence>
            </motion.button>
            <button
              type="button"
              data-copy-room-link
              onClick={copyRoomLink}
              className="relative h-12 overflow-hidden rounded-full border border-ink px-5 text-[14px] font-semibold transition-colors duration-200 hover:bg-ink hover:text-canvas"
            >
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={copied}
                  className="block"
                  initial={{ y: 18, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: -18, opacity: 0 }}
                >
                  {copied === "copied"
                    ? "Link copied. It opens this exact plan."
                    : copied === "failed"
                      ? "Couldn’t reach the clipboard"
                      : "Copy Room Link"}
                </motion.span>
              </AnimatePresence>
            </button>
            <p className="text-[12.5px] leading-[1.6] text-muted">
              The link carries the walls, door, window, style and every piece, so anyone who opens it gets this
              floorplan and shopping list.
            </p>
          </div>

          <div className="mt-9 border-t border-line pt-6">
            <BudgetOptimizer
              items={layout.placed.map((p) => p.item)}
              options={{ style, sameFootprint: true }}
              note={`Swaps pieces for cheaper ones in the same category${style === "Any" ? " and a shared style" : `, all ${style}`}, each inside its old footprint.`}
              onApply={applySwaps}
            />
          </div>
        </div>

        <ol data-architect-list className="self-start border-t border-line lg:col-span-8">
          <AnimatePresence initial={false}>
            {layout.placed.map((p, i) => {
              const isSaved = room.isSaved(p.item.id);
              return (
                <motion.li
                  key={p.item.id}
                  layout
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, transition: { duration: 0.15 } }}
                  transition={SPRING}
                  onPointerEnter={(e) => e.pointerType === "mouse" && setHover(p.item.id)}
                  onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)}
                  className="relative flex items-center gap-3 border-b border-line py-3 sm:gap-4"
                >
                  <motion.span
                    aria-hidden
                    className="absolute inset-y-0 -left-3 w-[3px] origin-top bg-accent"
                    initial={false}
                    animate={{ scaleY: hover === p.item.id || selected === p.item.id ? 1 : 0 }}
                  />
                  <span className="w-6 shrink-0 font-mono text-[12px] text-muted tabular-nums max-sm:hidden">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelected((cur) => (cur === p.item.id ? null : p.item.id))}
                    aria-pressed={selected === p.item.id}
                    aria-label={`Inspect ${p.item.brand} ${p.item.name}`}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-[3px] text-left sm:gap-4"
                  >
                    <Thumb item={p.item} index={i + 1} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px]">
                        <span className="font-semibold">{p.item.brand}</span>{" "}
                        <span className="text-muted">{p.item.name}</span>
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-[11.5px] text-muted tabular-nums">
                        {money(p.item.price)} · {CATEGORY_LABEL[p.item.category]}
                        <span className="max-sm:hidden">
                          {" "}
                          · {p.item.widthInches}″ × {p.item.depthInches}″{p.onTopOf ? " · on top" : ""}
                        </span>
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => room.toggleSaved(p.item.id)}
                    aria-pressed={isSaved}
                    aria-label={isSaved ? `Remove ${p.item.name} from My Room` : `Add ${p.item.name} to My Room`}
                    className={`grid size-11 shrink-0 place-items-center rounded-full border text-[16px] transition-colors duration-200 ${
                      isSaved ? "border-accent bg-accent text-[#F5F2EB]" : "border-line hover:border-accent hover:text-accent"
                    }`}
                  >
                    <motion.span
                      key={isSaved ? "y" : "n"}
                      initial={{ scale: 0.4, rotate: -90 }}
                      animate={{ scale: 1, rotate: 0 }}
                      transition={{ type: "spring", stiffness: 520, damping: 24 }}
                    >
                      {isSaved ? "✓" : "+"}
                    </motion.span>
                  </button>
                  <a
                    href={p.item.affiliateUrl}
                    target="_blank"
                    rel="noopener noreferrer sponsored"
                    aria-label={`Shop ${p.item.brand} ${p.item.name}, opens in a new tab`}
                    className="grid h-11 shrink-0 place-items-center rounded-full border border-line px-3 text-[12.5px] font-medium transition-colors duration-200 hover:border-ink max-sm:w-11 max-sm:px-0"
                  >
                    <span className="max-sm:hidden">Shop ↗</span>
                    <span aria-hidden className="sm:hidden">↗</span>
                  </a>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ol>
      </div>

      <AnimatePresence>
        {selectedItem && (
          <Inspector
            key="inspector"
            item={selectedItem}
            index={selectedIndex + 1}
            saved={room.isSaved(selectedItem.id)}
            onToggle={() => room.toggleSaved(selectedItem.id)}
            onClose={() => setSelected(null)}
          />
        )}
      </AnimatePresence>
    </section>
  );
}

/** Draw order: rugs first, floor pieces, then the things standing on them. */
function order(p: PlacedItem) {
  if (p.item.mount === "underlay") return 0;
  if (p.item.mount === "surface") return 3;
  if (p.item.mount === "tuck") return 2;
  return 1;
}

/* ───────────────────────────── Item card ───────────────────────────── */

/** The spec card for a piece picked on the plan or in the list. Pinned to the viewport's lower right. */
function Inspector({
  item,
  index,
  saved,
  onToggle,
  onClose,
}: {
  item: CatalogItem;
  index: number;
  saved: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  return (
    <motion.div
      role="dialog"
      aria-label={`${item.brand} ${item.name}`}
      data-architect-card={item.id}
      initial={{ opacity: 0, y: 28, scale: 0.96, filter: "blur(6px)" }}
      animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
      exit={{ opacity: 0, y: 20, scale: 0.97, transition: { duration: 0.18 } }}
      transition={{ type: "spring", stiffness: 420, damping: 32 }}
      className="fixed right-3 bottom-3 left-3 z-[70] max-h-[calc(100svh-96px)] overflow-y-auto rounded-[18px] border border-glass-edge bg-glass p-4 text-ink shadow-lift backdrop-blur-2xl backdrop-saturate-150 sm:right-6 sm:bottom-6 sm:left-auto sm:w-[360px] sm:p-5"
    >
      <div className="flex gap-4">
        <motion.span
          key={item.id}
          initial={{ opacity: 0, scale: 1.06 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.6, ease: EASE }}
          className="relative h-[120px] w-[96px] shrink-0 overflow-hidden rounded-[3px] bg-surface"
        >
          <Photo src={catalogPhoto(item, 240)} label={CATEGORY_LABEL[item.category]} className="absolute inset-0 h-full w-full !text-[17px]" />
        </motion.span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <p className="truncate text-[13px] font-semibold tracking-tight">{item.brand}</p>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close card"
              className="-mt-1 -mr-1 grid size-9 shrink-0 place-items-center rounded-full border border-line text-[16px] transition-colors duration-200 hover:border-ink"
            >
              ×
            </button>
          </div>
          <p className="font-mono text-[11px] text-muted tabular-nums">
            No. {String(index).padStart(2, "0")} · {CATEGORY_LABEL[item.category]}
          </p>
          <h3 className="mt-1.5 font-serif text-[24px] leading-[1.02] tracking-[-0.015em]">{item.name}</h3>
        </div>
      </div>
      <p className="mt-3 text-[13.5px] leading-[1.6] text-muted">{item.materialNote}</p>
      <div className="mt-3 flex items-baseline justify-between">
        <p className="font-mono text-[22px] font-medium tracking-tight tabular-nums">{money(item.price)}</p>
        <p className="font-mono text-[11px] text-muted tabular-nums">
          {item.widthInches}″ × {item.depthInches}″
        </p>
      </div>
      <div className="mt-4 grid gap-2">
        <motion.button
          type="button"
          onClick={onToggle}
          whileTap={{ scale: 0.96 }}
          className={`relative flex h-11 items-center justify-center overflow-hidden rounded-full text-[14px] font-semibold transition-colors duration-200 ${
            saved ? "border border-accent bg-transparent text-accent" : "bg-accent text-[#F5F2EB] hover:brightness-110"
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
          href={item.affiliateUrl}
          target="_blank"
          rel="noopener noreferrer sponsored"
          className="flex h-11 items-center justify-center rounded-full border border-line text-[14px] font-medium transition-colors duration-200 hover:border-ink hover:bg-ink hover:text-canvas"
        >
          Shop at {item.brand} ↗
        </a>
      </div>
    </motion.div>
  );
}
