"use client";

import { AnimatePresence, motion } from "framer-motion";
import dynamic from "next/dynamic";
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
import { SITE_URL } from "@/lib/site";
import { LOAD_PLAN_EVENT, type LoadPlanDetail } from "@/lib/planBridge";
import { BLUEPRINT_KEYS, decodeBlueprint, encodeBlueprint } from "@/lib/roomBlueprint";
import { COMFORT_FROM, PINCH_BELOW, clearanceMap, deltaBadges, layoutDelta, placeLabels, rectangleOpenings, walkability, zoneNotes, zoneReadout, type ClearanceMap, type LayoutDelta } from "@/lib/roomFit";
import { catalogPhoto, dimensionsOf } from "@/lib/roomItems";
import { parseDraft, type RoomDraft } from "@/lib/roomDraft";
import {
  DOOR_WIDTH,
  ROOM_PRESETS,
  WINDOW_WIDTH,
  bezierPoint,
  formatFeetInches,
  framePoint,
  generateRoom,
  isValidShape,
  nextSeed,
  OWNED_KEYS,
  OWNED_LABEL,
  leanestEssentials,
  planStatus,
  pointSegmentDistance,
  rectangleVertices,
  segmentsOf,
  type Opening,
  type OwnedKey,
  type PlacedItem,
  type Pt,
  type RoomPreset,
  type Segment,
  type Vertex,
} from "@/lib/roomEngine";
import { BudgetOptimizer } from "./BudgetOptimizer";
import { planBudgetRescue, isVerified } from "@/lib/budgetRescue";
import { RetailLink } from "./RetailLink";
import { MountChip } from "./MountChip";
import { Photo } from "./Photo";
import { useRoom } from "./RoomProvider";

/**
 * The first-person view pulls in three.js, so it only loads when someone
 * steps inside. The home page bundle never carries it.
 */
const loadFirstPerson = () => import("./RoomFirstPersonView");
const RoomFirstPersonView = dynamic(() => loadFirstPerson().then((m) => m.RoomFirstPersonView), {
  ssr: false,
  loading: () => (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-canvas">
      <p className="font-mono text-[12px] text-muted">Raising the walls to 9′ 0″…</p>
    </div>
  ),
});

/* ───────────────────────────── Constants ───────────────────────────── */

const EASE = [0.22, 1, 0.36, 1] as const;
const SPRING = { type: "spring", stiffness: 420, damping: 32 } as const;

/** The drafting sheet: corners live between 0 and 24 ft, on a 6-inch grid. */
const MAX_FT = 24;
const MAX_IN = MAX_FT * 12;
const SNAP = 6;

/** Wall thickness drawn outside the room line, inches. */
const T = 6;
/** Sheet margin around the 24 ft drafting limit, inches. Room for wall tags on every side. */
const PAD = 46;
const VB_X = -PAD;
const VB_Y = -PAD;
const VB_W = PAD * 2 + MAX_IN;
const VB_H = PAD * 2 + MAX_IN;

/** Gap kept between a door and a window that share a wall. */
const FIXTURE_GAP = 6;
/** How deep the daylight beam reaches into the room. */
const DAYLIGHT_DEPTH = 84;

/** Pill styles for the Fit Check readout: solid ink is fine, dashed terracotta needs attention. */
const PILL = {
  clear: "border-ink bg-ink text-canvas",
  snug: "border-ink text-ink",
  pinch: "border-dashed border-accent text-accent",
  none: "border-line text-muted",
} as const;

/** The guided bar opens at $1,200: enough for a real bed, desk and chair with room to spare. */
const DEFAULT_BUDGET = 1200;
const MIN_BUDGET = 100;
const MAX_BUDGET = 50000;
const QUICK_BUDGETS = [800, 1200, 1800] as const;
const ADVANCED_BUDGETS = [4000, 10000] as const;
const clampBudget = (n: number) => Math.min(MAX_BUDGET, Math.max(MIN_BUDGET, Math.round(n)));

const CATEGORY_LABEL: Record<CatalogCategory, string> = {
  desk: "Desk",
  seating: "Seating",
  bed_sofa: "Bed or sofa",
  lighting: "Lighting",
  rug: "Rug",
  storage: "Storage",
  tech_decor: "Tech and decor",
};

const DEFAULT_PRESET = ROOM_PRESETS[0]!;

/** The room the page opens with, and where Start over returns to. */
const DEFAULT_DRAFT: RoomDraft = {
  vertices: DEFAULT_PRESET.vertices,
  door: DEFAULT_PRESET.door,
  win: DEFAULT_PRESET.window,
  style: "Any",
  budget: DEFAULT_BUDGET,
  owned: [],
  advanced: false,
  seed: 0,
  pinned: null,
};
const DEFAULT_DRAFT_KEY = JSON.stringify(DEFAULT_DRAFT);

/** Bounding-box size of a floorplan as `12′ × 14′ 6″`. */
const draftDims = (v: readonly Vertex[]) => {
  const xs = v.map((p) => p.x);
  const ys = v.map((p) => p.y);
  return `${formatFeetInches(Math.max(...xs) - Math.min(...xs))} × ${formatFeetInches(Math.max(...ys) - Math.min(...ys))}`;
};

const CATEGORY_OF: Record<OwnedKey, CatalogCategory> = { bed: "bed_sofa", desk: "desk", chair: "seating" };

/* ───────────────────────────── Geometry ───────────────────────────── */

interface Fixture {
  /** The wall's id (its start vertex). */
  wall: string;
  /** Desired distance from the wall's start corner to the near edge, inches. */
  offset: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const snap = (n: number) => clamp(Math.round(n / SNAP) * SNAP, 0, MAX_IN);

const poly = (pts: Pt[]) => pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");

/** The floor outline as an SVG path, with true quadratic curves. */
function roomPath(segs: readonly Segment[]): string {
  if (segs.length === 0) return "";
  const first = segs[0]!;
  let d = `M ${first.a.x} ${first.a.y}`;
  for (const s of segs) {
    d += s.curved ? ` Q ${s.control.x.toFixed(2)} ${s.control.y.toFixed(2)} ${s.b.x} ${s.b.y}` : ` L ${s.b.x} ${s.b.y}`;
  }
  return `${d} Z`;
}

/** Nearest straight wall to a point, and the position along it. */
function nearestWall(p: Pt, segs: readonly Segment[]): { seg: Segment; u: number } | null {
  let best: { seg: Segment; u: number; d: number } | null = null;
  for (const s of segs) {
    if (s.curved) continue;
    const d = pointSegmentDistance(p, s.a, s.b);
    if (!best || d < best.d) {
      const u = clamp((p.x - s.a.x) * s.d.x + (p.y - s.a.y) * s.d.y, 0, s.length);
      best = { seg: s, u, d };
    }
  }
  return best && { seg: best.seg, u: best.u };
}

/**
 * Seats a fixture on a straight wall: falls back to the longest straight wall if
 * its own is gone or curved, clamps it onto the wall and, if it shares the wall
 * with `other`, slides it to the nearest free side.
 */
function seat(
  f: Fixture,
  width: number,
  kind: Opening["kind"],
  segs: readonly Segment[],
  other?: Opening,
): Opening | null {
  let s = segs.find((x) => x.id === f.wall && !x.curved);
  let offset = f.offset;
  if (!s) {
    s = [...segs].filter((x) => !x.curved).sort((a, b) => b.length - a.length)[0];
    if (!s) return null;
    offset = (s.length - width) / 2;
  }
  const len = Math.floor(s.length);
  const w = Math.min(width, len);
  const max = len - w;
  const clamped = clamp(Math.round(offset), 0, max);
  const base: Opening = { kind, wall: s.id, offsetInches: clamped, widthInches: w };
  if (!other || other.wall !== s.id) return base;
  const a0 = other.offsetInches - FIXTURE_GAP;
  const a1 = other.offsetInches + other.widthInches + FIXTURE_GAP;
  if (clamped + w <= a0 || clamped >= a1) return base;
  const cands = [a0 - w, a1].filter((c) => c >= 0 && c <= max);
  if (cands.length === 0) return base; // Wall too short for both: let them share it.
  cands.sort((p, q) => Math.abs(p - clamped) - Math.abs(q - clamped));
  return { ...base, offsetInches: cands[0]! };
}

const sameShape = (a: readonly Vertex[], b: readonly Vertex[]) =>
  a.length === b.length &&
  a.every((v, i) => {
    const w = b[i]!;
    return v.x === w.x && v.y === w.y && (v.curveBulge ?? 0) === (w.curveBulge ?? 0);
  });

/**
 * A plain rectangle: four straight walls, opposite sides parallel and equal, every corner square.
 * Drag one corner out of true and the shape is no longer a rectangle, whatever its name was a moment ago.
 */
const isRectangle = (v: readonly Vertex[]) => {
  if (v.length !== 4 || v.some((p) => (p.curveBulge ?? 0) !== 0)) return false;
  const [a, b, c, d] = v as [Vertex, Vertex, Vertex, Vertex];
  const TOL = 0.5;
  const parallelogram = Math.abs(a.x + c.x - (b.x + d.x)) < TOL && Math.abs(a.y + c.y - (b.y + d.y)) < TOL;
  const square = Math.abs((b.x - a.x) * (d.x - a.x) + (b.y - a.y) * (d.y - a.y)) < TOL;
  return parallelogram && square;
};

/** Wall length for callouts: the arc for a curve, the chord for a straight wall. */
const wallLabel = (s: Segment) => (s.curved ? `⌒ ${formatFeetInches(s.length)}` : formatFeetInches(s.length));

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
  hideLabel,
}: {
  group: string;
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  hideLabel?: boolean;
}) {
  return (
    <div>
      {!hideLabel && <p className="mb-2.5 text-[12.5px] text-muted">{label}</p>}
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

/** "door", "window", `v:{vertex id}` for a corner or `b:{wall id}` for a bend handle. */
type DragKey = string;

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
  const { item, box } = p;
  const round = item.category === "lighting" || (item.category === "tech_decor" && item.mount === "floor");
  const rug = item.mount === "underlay";
  const surface = item.mount === "surface";
  const r = Math.min(box.w, box.h) / 2;
  const stroke = lit ? "stroke-accent" : rug ? "stroke-muted" : "stroke-ink";
  const fill = lit ? "fill-accent/15" : rug ? "fill-[url(#rug-hatch)]" : surface ? "fill-canvas" : "fill-[var(--room-piece)]";
  const small = px(1) > 0.7; // under ~1.4 px per inch, as on phones
  const tagR = px(surface || small ? 6.5 : 9);
  const e = 2; // front edge inset

  return (
    <motion.g
      data-placed={item.id}
      initial={{ opacity: 0, scale: 0.6 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.6 }}
      transition={SPRING}
      style={{ transformBox: "fill-box", transformOrigin: "center" }}
      onPointerEnter={(ev) => ev.pointerType === "mouse" && onHover(item.id)}
      onPointerLeave={(ev) => ev.pointerType === "mouse" && onHover(null)}
      onClick={() => onSelect(item.id)}
      onKeyDown={(ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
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
      <motion.g initial={false} animate={{ x: box.cx, y: box.cy }} transition={SPRING}>
        {/* The footprint turns with its wall, so pieces sit square to angled walls. */}
        <g transform={`rotate(${p.angle})`}>
          {round ? (
            <motion.circle
              initial={false}
              animate={{ r }}
              transition={SPRING}
              cx={0}
              cy={0}
              className={`${fill} ${stroke}`}
              strokeWidth={lit ? 1.6 : 1}
              vectorEffect="non-scaling-stroke"
            />
          ) : (
            <motion.rect
              initial={false}
              animate={{ x: -box.w / 2, y: -box.h / 2, width: box.w, height: box.h }}
              transition={SPRING}
              rx={rug ? 0 : 1.5}
              className={`${fill} ${stroke}`}
              strokeWidth={lit ? 1.6 : surface ? 0.75 : 1}
              strokeDasharray={rug ? "4 3" : undefined}
              vectorEffect="non-scaling-stroke"
            />
          )}
          {/* Front edge: the side that faces into the room. */}
          {(p.wall || p.zone) && !rug && !round && (
            <line
              x1={-box.w / 2 + e}
              y1={box.h / 2 - e}
              x2={box.w / 2 - e}
              y2={box.h / 2 - e}
              className={stroke}
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          )}
        </g>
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

/** Where a wall's length tag sits: outside the wall, turned to read along it (never upside down). */
function tagGeometry(s: Segment, px: (n: number) => number) {
  const out = T + px(13);
  const at = { x: s.mid.x - s.n.x * out, y: s.mid.y - s.n.y * out };
  let deg = (Math.atan2(s.d.y, s.d.x) * 180) / Math.PI;
  let dir = { x: s.d.x, y: s.d.y };
  if (deg >= 90 || deg < -90) {
    deg = deg >= 90 ? deg - 180 : deg + 180;
    dir = { x: -dir.x, y: -dir.y };
  }
  const label = wallLabel(s);
  const fs = px(10.5);
  const bw = label.length * fs * 0.62 + px(8);
  const bh = fs + px(6);
  // The split button rides just after the label, on the same line.
  const gap = bw / 2 + px(13);
  // Short walls on small screens have no room for both: the + takes the tag's place,
  // and the length shows while the wall is being edited.
  const roomy = s.length >= bw + px(40);
  const plus = roomy ? { x: at.x + dir.x * gap, y: at.y + dir.y * gap } : at;
  return { at, deg, label, fs, bw, bh, plus, roomy };
}

/** A wall's length, set outside the wall and turned to read along it. */
function WallTag({ s, active, px }: { s: Segment; active: boolean; px: (n: number) => number }) {
  const { at, deg, label, fs, bw, bh, roomy } = tagGeometry(s, px);
  if (!roomy && !active) return null;
  return (
    <g transform={`translate(${at.x.toFixed(2)} ${at.y.toFixed(2)}) rotate(${deg.toFixed(2)})`} pointerEvents="none">
      <rect x={-bw / 2} y={-bh / 2} width={bw} height={bh} className="fill-canvas" />
      <text
        textAnchor="middle"
        dominantBaseline="central"
        className={`font-mono tabular-nums ${active ? "fill-accent" : "fill-ink"}`}
        style={{ fontSize: fs }}
      >
        {label}
      </text>
    </g>
  );
}

/** Clearance heatmap: door swing, pinch zones in terracotta, comfortable walkways as dimension lines. */
function ClearanceLayer({
  map,
  placed,
  bounds,
  clip,
  px,
}: {
  map: ClearanceMap;
  clip: string;
  placed: readonly PlacedItem[];
  bounds: { x: number; y: number; w: number; h: number };
  px: (n: number) => number;
}) {
  const fs = px(10.5);
  const labelH = fs + px(7);
  const labelW = (t: string) => t.length * fs * 0.62 + px(10);
  // Furniture number tags are obstacles: no measurement may sit on one.
  const obstacles = placed.map((p) => {
    const r = px(p.item.mount === "surface" || px(1) > 0.7 ? 6.5 : 9) + px(4);
    return { x: p.box.cx - r, y: p.box.cy - r, w: r * 2, h: r * 2 };
  });
  const door = map.door;
  // Phones have no room for the word: the legend names the swing.
  const swingText = px(1) > 0.7 ? `${door?.radius ?? 30}″` : `${door?.radius ?? 30}″ swing`;
  const items = [
    ...(door ? [{ key: "swing", at: door.mid, text: swingText }] : []),
    ...map.zones.map((z) => ({ key: z.id, at: { x: (z.a.x + z.b.x) / 2, y: (z.a.y + z.b.y) / 2 }, text: `${z.inches}″` })),
  ];
  const spots = placeLabels(
    items.map((i) => ({ key: i.key, at: i.at, w: labelW(i.text), h: labelH })),
    obstacles,
    bounds,
  );
  const blocked = (door?.blockedBy.length ?? 0) > 0;
  const tick = px(4);

  return (
    <g data-clearance-overlay data-pinch-count={map.pinchCount} pointerEvents="none" aria-hidden>
      <g clipPath={`url(#${clip})`}>
      {door && (
        <g data-door-swing data-blocked={blocked ? "true" : "false"}>
          <polygon points={poly(door.sector)} className={blocked ? "fill-accent" : "fill-ink"} opacity={blocked ? 0.2 : 0.07} />
          <polyline
            points={poly(door.arc)}
            fill="none"
            className={blocked ? "stroke-accent" : "stroke-ink"}
            strokeWidth={1}
            strokeDasharray="4 3"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      )}
      {/* No fade: the heatmap must repaint on the same frame as the plan. */}
        {map.zones.map((z) => {
          const pinch = z.cls === "pinch";
          const dx = z.b.x - z.a.x;
          const dy = z.b.y - z.a.y;
          const len = Math.hypot(dx, dy) || 1;
          // End ticks run square to the measured line.
          const tx = (-dy / len) * tick;
          const ty = (dx / len) * tick;
          return (
            <g key={z.id} data-clearance-zone={z.cls} data-inches={z.inches} data-kind={z.kind}>
              {pinch ? (
                <polygon
                  points={poly(z.poly)}
                  className="fill-accent stroke-accent"
                  fillOpacity={0.2}
                  strokeWidth={1}
                  strokeDasharray="4 3"
                  vectorEffect="non-scaling-stroke"
                />
              ) : (
                <>
                  <line x1={z.a.x} y1={z.a.y} x2={z.b.x} y2={z.b.y} className="stroke-ink" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                  {[z.a, z.b].map((e, i) => (
                    <line key={i} x1={e.x - tx} y1={e.y - ty} x2={e.x + tx} y2={e.y + ty} className="stroke-ink" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                  ))}
                </>
              )}
            </g>
          );
        })}
      </g>
      {items.map((i) => {
        const sp = spots.get(i.key);
        if (!sp) return null;
        const isSwing = i.key === "swing";
        const zone = map.zones.find((z) => z.id === i.key);
        const pinch = isSwing ? blocked : zone?.cls === "pinch";
        const w = labelW(i.text);
        return (
          <g key={i.key} data-clearance-label={i.key} data-label-text={i.text}>
            {sp.moved && (
              <line x1={i.at.x} y1={i.at.y} x2={sp.x} y2={sp.y} className={pinch ? "stroke-accent" : "stroke-ink"} strokeWidth={0.75} opacity={0.7} vectorEffect="non-scaling-stroke" />
            )}
            <rect
              x={sp.x - w / 2}
              y={sp.y - labelH / 2}
              width={w}
              height={labelH}
              rx={px(2)}
              className={`fill-canvas ${pinch ? "stroke-accent" : "stroke-ink"}`}
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
            <text
              x={sp.x}
              y={sp.y}
              textAnchor="middle"
              dominantBaseline="central"
              className={`font-mono tabular-nums ${pinch ? "fill-accent" : "fill-ink"}`}
              style={{ fontSize: fs }}
            >
              {i.text}
            </text>
          </g>
        );
      })}
    </g>
  );
}

/* ───────────────────────────── Main ───────────────────────────── */

export function RoomArchitect() {
  const uid = useId().replace(/:/g, "");
  const [vertices, setVertices] = useState<Vertex[]>(DEFAULT_PRESET.vertices);
  const [door, setDoor] = useState<Fixture>(DEFAULT_PRESET.door);
  const [win, setWin] = useState<Fixture>(DEFAULT_PRESET.window);
  const [style, setStyle] = useState<Style | "Any">("Any");
  const [budget, setBudget] = useState<number>(DEFAULT_BUDGET);
  const [budgetText, setBudgetText] = useState(String(DEFAULT_BUDGET));
  const [owned, setOwned] = useState<OwnedKey[]>([]);
  const [advanced, setAdvanced] = useState(false);
  const [seed, setSeed] = useState(0);
  const [hover, setHover] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  /** Exact pieces to place (from the optimizer or a shared link). Null lets the engine choose. */
  const [pinned, setPinned] = useState<string[] | null>(null);
  const [fromLink, setFromLink] = useState(false);
  /** Set when a lookbook room or the Fit Check loaded the plan. Cleared by any change to the room. */
  const [loadedFrom, setLoadedFrom] = useState<string | null>(null);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const [inside, setInside] = useState(false);
  /** Null follows the plan: the clearance overlay opens by itself when the room is crowded. */
  const [overlayPref, setOverlayPref] = useState<boolean | null>(null);
  const stepInRef = useRef<HTMLButtonElement>(null);
  const room = useRoom();
  const sectionRef = useRef<HTMLElement>(null);
  const [drag, setDrag] = useState<DragKey | null>(null);
  const [scale, setScale] = useState(2);
  const svgRef = useRef<SVGSVGElement>(null);
  const pointerRef = useRef<number | null>(null);
  const idRef = useRef(0);
  /** What the last lookbook or Fit Check load (or Start over) replaced, so one tap puts it back. */
  const [replaced, setReplaced] = useState<{ prev: RoomDraft; prevLoadedFrom: string | null; text: string } | null>(null);
  const liveRef = useRef<RoomDraft>(DEFAULT_DRAFT);
  const loadedFromRef = useRef<string | null>(null);
  const linkLoadedRef = useRef(false);
  const newId = () => `w${++idRef.current}`;

  // Px per plan inch, so strokes, text and hit targets stay a constant screen size.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const measure = () => {
      // The sheet can letterbox under max-height, so read the real scale off the box.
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

  // Touch: a drag that starts on a handle must never turn into a page scroll halfway through.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onStart = (e: TouchEvent) => {
      const h = (e.target as Element | null)?.closest?.("[data-handle]");
      if (h && h.getAttribute("data-handle") !== "split") e.preventDefault();
    };
    const onMove = (e: TouchEvent) => {
      if (pointerRef.current !== null) e.preventDefault();
    };
    svg.addEventListener("touchstart", onStart, { passive: false });
    svg.addEventListener("touchmove", onMove, { passive: false });
    return () => {
      svg.removeEventListener("touchstart", onStart);
      svg.removeEventListener("touchmove", onMove);
    };
  }, []);

  const segments = useMemo(() => segmentsOf(vertices), [vertices]);
  const segById = useMemo(() => new Map(segments.map((s) => [s.id, s])), [segments]);
  const path = useMemo(() => roomPath(segments), [segments]);

  const openings = useMemo(() => {
    const fallback = (kind: Opening["kind"], width: number): Opening => ({
      kind,
      wall: segments[0]!.id,
      offsetInches: 0,
      widthInches: width,
    });
    const d: Opening = { ...(seat(door, DOOR_WIDTH, "door", segments) ?? fallback("door", DOOR_WIDTH)), swing: "in" };
    const w: Opening = seat(win, WINDOW_WIDTH, "window", segments, d) ?? fallback("window", WINDOW_WIDTH);
    return { door: d, window: w };
  }, [door, win, segments]);

  const layout = useMemo(
    () =>
      generateRoom({
        vertices,
        openings: [openings.door, openings.window],
        style,
        budget,
        owned,
        seed,
        exactIds: pinned ?? undefined,
      }),
    [vertices, openings, style, budget, owned, seed, pinned],
  );

  const clearance = useMemo(() => clearanceMap(layout), [layout]);
  const overlayOn = overlayPref ?? clearance.crowded;

  /**
   * What the last owned-toggle or swap did to the money and the walkway. Derived
   * during render, not in an effect, so the badge lands on the same frame as the
   * plan. Reshaping the room rebases silently: that is not a swap.
   */
  const geoKey = JSON.stringify([vertices, door, win]);
  const ownedKey = owned.join(",");
  const idsKey = layout.placed.map((p) => p.item.id).join(",");
  const [lastFit, setLastFit] = useState<{ geo: string; owned: string; ids: string; total: number; walkway: number | null; delta: LayoutDelta | null; cause: string }>(
    () => ({ geo: geoKey, owned: ownedKey, ids: idsKey, total: layout.total, walkway: clearance.tightest, delta: null, cause: "" }),
  );
  if (lastFit.geo !== geoKey) {
    setLastFit({ geo: geoKey, owned: ownedKey, ids: idsKey, total: layout.total, walkway: clearance.tightest, delta: null, cause: "" });
  } else if (lastFit.owned !== ownedKey || lastFit.ids !== idsKey) {
    setLastFit({
      geo: geoKey,
      owned: ownedKey,
      ids: idsKey,
      total: layout.total,
      walkway: clearance.tightest,
      delta: layoutDelta({ total: lastFit.total, walkway: lastFit.walkway }, { total: layout.total, walkway: clearance.tightest }),
      cause: lastFit.owned !== ownedKey ? "Owned piece" : "Swap",
    });
  }

  const activePreset =
    ROOM_PRESETS.find((p) => sameShape(p.vertices, vertices))?.key ?? (isRectangle(vertices) ? "rectangle" : "custom");

  const applyPreset = (key: RoomPreset["key"] | "custom") => {
    const p = ROOM_PRESETS.find((x) => x.key === key);
    if (!p) return;
    setVertices(p.vertices);
    setDoor(p.door);
    setWin(p.window);
  };

  /* ── Shared blueprint links ── */

  // Open a shared link exactly as it was sent, then tidy the address bar.
  useEffect(() => {
    const bp = decodeBlueprint(window.location.search);
    if (!bp) return;
    linkLoadedRef.current = true;
    const verts = bp.vertices ?? DEFAULT_PRESET.vertices;
    const isRect = verts.length === 4 && verts[0]?.id === "nw";
    const fixture = (f: { segment: number; offset: number } | undefined, fallback: Fixture): Fixture => {
      if (f) return { wall: verts[f.segment]?.id ?? "", offset: f.offset };
      if (!bp.vertices || isRect) {
        // Old links without a door or window used a south door and a north window.
        if (fallback.wall === "se" && isRect) return { wall: "se", offset: (verts[1]?.x ?? 144) - 18 - DOOR_WIDTH };
        return fallback;
      }
      return { wall: "", offset: 0 };
    };
    const d = fixture(bp.door, DEFAULT_PRESET.door);
    const wn = fixture(bp.win, DEFAULT_PRESET.window);
    const st = bp.style ?? "Any";
    const linkBudget = clampBudget(bp.budget ?? DEFAULT_BUDGET);
    const linkOwned = bp.owned ?? [];
    const sd = bp.seed ?? 0;
    setVertices(verts);
    setDoor(d);
    setWin(wn);
    setStyle(st);
    setBudget(linkBudget);
    setBudgetText(String(linkBudget));
    setOwned(linkOwned);
    if (bp.vertices && (verts.length > 4 || verts.some((v) => v.curveBulge))) setAdvanced(true);
    if (linkBudget > 1800) setAdvanced(true);
    setSeed(sd);
    if (bp.items) {
      // If the engine would pick the same pieces anyway, let it; otherwise place the list exactly.
      const segs = segmentsOf(verts);
      const dO: Opening = { ...(seat(d, DOOR_WIDTH, "door", segs) ?? { kind: "door", wall: "", offsetInches: 0, widthInches: DOOR_WIDTH }), swing: "in" };
      const wO = seat(wn, WINDOW_WIDTH, "window", segs, dO);
      const base = generateRoom({
        vertices: verts,
        openings: wO ? [dO, wO] : [dO],
        style: st,
        budget: linkBudget,
        owned: linkOwned,
        seed: sd,
      });
      const same = base.placed.filter((p) => !p.owned).map((p) => p.item.id).join(",") === bp.items.join(",");
      setPinned(same ? null : bp.items);
    }
    setFromLink(true);
    const params = new URLSearchParams(window.location.search);
    BLUEPRINT_KEYS.forEach((k) => params.delete(k));
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}#architect`);
    window.setTimeout(() => document.getElementById("architect")?.scrollIntoView({ behavior: "smooth" }), 400);
  }, []);

  // A lookbook room or the Fit Check hands over a footprint, owned pieces and (for rooms) the exact pieces.
  // The visitor's own budget cap stays put unless the scenario sets one, and so do their walls when `keepRoom` is set.
  // Whatever it replaces is kept for the Undo banner.
  useEffect(() => {
    const onLoad = (e: Event) => {
      const d = (e as CustomEvent<LoadPlanDetail>).detail;
      const prev = liveRef.current;
      const o = rectangleOpenings(d.widthFt);
      const budgetNext = d.budget !== undefined ? clampBudget(d.budget) : prev.budget;
      const next: RoomDraft = {
        vertices: d.keepRoom ? prev.vertices : rectangleVertices(Math.round(d.widthFt * 12), Math.round(d.lengthFt * 12)),
        door: d.keepRoom ? prev.door : o.door,
        win: d.keepRoom ? prev.win : o.window,
        style: d.style,
        budget: budgetNext,
        owned: d.owned,
        advanced: prev.advanced || budgetNext > 1800,
        seed: 0,
        pinned: d.items ?? null,
      };
      if (JSON.stringify(prev) !== JSON.stringify(next)) {
        setReplaced({
          prev,
          prevLoadedFrom: loadedFromRef.current,
          text: d.keepRoom
            ? `Loaded ${d.label} into your ${draftDims(prev.vertices)} room.`
            : `Loaded ${d.label}: your ${draftDims(prev.vertices)} room is now ${draftDims(next.vertices)}.`,
        });
      }
      applyDraft(next);
      setLoadedFrom(d.label);
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document.getElementById("plan")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    };
    window.addEventListener(LOAD_PLAN_EVENT, onLoad);
    return () => window.removeEventListener(LOAD_PLAN_EVENT, onLoad);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** The pieces to buy. Anything already owned takes floor space but never reaches My Room or a link. */
  const bought = layout.placed.filter((p) => !p.owned);
  const placedIds = bought.map((p) => p.item.id);
  const status = useMemo(() => {
    const base = planStatus(layout, money);
    // An exact list (a lookbook room or a share link) was never trimmed to the cap, so say what to do about the gap.
    if (pinned && layout.overBy > 0 && layout.essentials.every((e) => e.state !== "missing")) {
      return {
        ...base,
        detail: `This exact set costs ${money(layout.total)}, ${money(layout.overBy)} over your ${money(layout.budget)} cap. Raise the cap, or swap pieces below to bring it down.`,
      };
    }
    return base;
  }, [layout, pinned]);

  const roomLink = () => {
    const index = (wall: string) => Math.max(0, vertices.findIndex((v) => v.id === wall));
    const params = encodeBlueprint({
      vertices,
      door: { segment: index(openings.door.wall), offset: openings.door.offsetInches },
      win: { segment: index(openings.window.wall), offset: openings.window.offsetInches },
      style,
      budget,
      items: placedIds,
      seed,
      owned,
    });
    const url = new URL(SITE_URL);
    url.pathname = window.location.pathname;
    url.search = params.toString();
    url.hash = "architect";
    return url.toString();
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
    const next = clampBudget(b);
    setBudget(next);
    setBudgetText(String(next));
    setPinned(null);
  };
  const typeBudget = (raw: string) => {
    const digits = raw.replace(/[^0-9]/g, "").slice(0, 5);
    setBudgetText(digits);
    // Wait for a believable figure, so typing "1200" never plans around "$1".
    if (digits && Number(digits) >= 300) {
      setBudget(clampBudget(Number(digits)));
      setPinned(null);
    }
  };
  const toggleOwned = (k: OwnedKey) => {
    setOwned((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]));
    setPinned(null);
  };
  const applySwaps = (swaps: Swap[]) => {
    const map = new Map(swaps.map((s) => [s.from.id, s.to.id]));
    setPinned(placedIds.map((id) => map.get(id) ?? id));
    // Pieces already in My Room follow their cheaper stand-ins.
    swaps.forEach((s) => room.isSaved(s.from.id) && room.replace(s.from.id, s.to.id));
    if (selected && map.has(selected)) setSelected(map.get(selected) ?? null);
  };

  /* ── Auto-Fit Under Budget ── */

  /** The last Auto-Fit, kept so Undo Swaps can put the room back exactly as it was. */
  const [rescue, setRescue] = useState<{ prevPinned: string[] | null; swaps: Swap[]; afterIds: string[]; before: number } | null>(null);
  const liveDraft: RoomDraft = { vertices, door, win, style, budget, owned, advanced, seed, pinned };
  liveRef.current = liveDraft;
  loadedFromRef.current = loadedFrom;
  /** Swaps the whole working room in one go: restore, undo, preset load and Start over all land here. */
  const applyDraft = (d: RoomDraft) => {
    setVertices(d.vertices);
    setDoor(d.door);
    setWin(d.win);
    setStyle(d.style);
    setBudget(d.budget);
    setBudgetText(String(d.budget));
    setOwned(d.owned);
    setAdvanced(d.advanced || d.budget > 1800);
    setSeed(d.seed);
    setPinned(d.pinned);
    setSelected(null);
    setFromLink(false);
    setRescue(null);
  };
  /* ── Working draft: restored on load, saved on every change ── */

  const [draftReady, setDraftReady] = useState(false);
  useEffect(() => {
    if (!room.hydrated || draftReady) return;
    // A shared blueprint link was opened exactly as sent; it wins over the saved draft.
    if (!linkLoadedRef.current) {
      const d = parseDraft(room.readDraft());
      if (d && isValidShape(d.vertices)) applyDraft({ ...d, budget: clampBudget(d.budget) });
    }
    setDraftReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.hydrated]);

  const draftKey = JSON.stringify(liveDraft);
  useEffect(() => {
    if (!draftReady) return;
    // The default room needs no draft: drop the key so a fresh visit starts clean.
    room.saveDraft(draftKey === DEFAULT_DRAFT_KEY ? null : (JSON.parse(draftKey) as object));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftReady, draftKey]);

  const undoReplace = () => {
    if (!replaced) return;
    applyDraft(replaced.prev);
    setLoadedFrom(replaced.prevLoadedFrom);
    setReplaced(null);
  };

  const startOver = () => {
    const prev = liveRef.current;
    if (JSON.stringify(prev) !== DEFAULT_DRAFT_KEY) {
      setReplaced({ prev, prevLoadedFrom: loadedFromRef.current, text: "Started over from the default room." });
    }
    applyDraft(DEFAULT_DRAFT);
    setLoadedFrom(null);
    setOverlayPref(null);
    setInside(false);
    room.saveDraft(null);
  };

  const rescuePlan = useMemo(() => {
    if (layout.overBy <= 0 || bought.length === 0) return null;
    return planBudgetRescue({
      cap: budget,
      items: bought.map((p) => p.item),
      style,
      plan: (ids) =>
        generateRoom({ vertices, openings: [openings.door, openings.window], style, budget, owned, seed, exactIds: ids }),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, vertices, openings, style, budget, owned, seed]);
  const rescueLive = rescue !== null && rescue.afterIds.join(",") === placedIds.join(",");
  const autoFit = () => {
    if (!rescuePlan || rescuePlan.swaps.length === 0) return;
    setRescue({ prevPinned: pinned, swaps: rescuePlan.swaps, afterIds: rescuePlan.ids, before: layout.total });
    applySwaps(rescuePlan.swaps);
  };
  const undoAutoFit = () => {
    if (!rescue) return;
    setPinned(rescue.prevPinned);
    rescue.swaps.forEach((s) => room.isSaved(s.to.id) && room.replace(s.to.id, s.from.id));
    if (selected) {
      const back = rescue.swaps.find((s) => s.to.id === selected);
      if (back) setSelected(back.from.id);
    }
    setRescue(null);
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

  /* ── Shape edits ── */

  /** Applies a new floorplan only if it is still a clean, drawable room. */
  const commit = (next: Vertex[]) => {
    const tamed = next.map((v, i) => {
      if (!v.curveBulge) return v;
      const w = next[(i + 1) % next.length]!;
      const cap = Math.floor(Math.hypot(w.x - v.x, w.y - v.y) / 2);
      return Math.abs(v.curveBulge) > cap ? { ...v, curveBulge: Math.sign(v.curveBulge) * cap } : v;
    });
    const straight = segmentsOf(tamed).some((s) => !s.curved);
    if (!straight || !isValidShape(tamed)) return false;
    setVertices(tamed);
    return true;
  };

  const moveVertex = (id: string, x: number, y: number) => {
    const sx = snap(x);
    const sy = snap(y);
    const cur = vertices.find((v) => v.id === id);
    if (!cur || (cur.x === sx && cur.y === sy)) return;
    commit(vertices.map((v) => (v.id === id ? { ...v, x: sx, y: sy } : v)));
  };

  const bendWall = (id: string, bulge: number) => {
    const s = segById.get(id);
    if (!s) return;
    const cap = Math.floor(s.chord / 2);
    let b = clamp(Math.round(bulge), -cap, cap);
    if (Math.abs(b) < 4) b = 0; // a near-straight wall snaps straight
    if (b === s.bulge) return;
    commit(
      vertices.map((v) => {
        if (v.id !== id) return v;
        const { curveBulge: _drop, ...rest } = v;
        return b ? { ...rest, curveBulge: b } : rest;
      }),
    );
  };

  /** Splits a wall at its midpoint. A curved wall becomes two gentler curves. */
  const splitWall = (id: string) => {
    const i = vertices.findIndex((v) => v.id === id);
    const s = segById.get(id);
    if (i < 0 || !s || vertices.length >= 32) return;
    const m = s.curved ? bezierPoint(s.a, s.control, s.b, 0.5) : s.mid;
    const quarter = Math.round(s.bulge / 4);
    const nv: Vertex = { id: newId(), x: Math.round(m.x), y: Math.round(m.y) };
    if (quarter) nv.curveBulge = quarter;
    const head = { ...vertices[i]! };
    delete head.curveBulge;
    if (quarter) head.curveBulge = quarter;
    const next = [...vertices.slice(0, i), head, nv, ...vertices.slice(i + 1)];
    if (!commit(next)) return;
    // A door or window past the new corner moves onto the new wall.
    const half = Math.hypot(nv.x - s.a.x, nv.y - s.a.y);
    const follow = (f: Fixture, width: number): Fixture =>
      f.wall === id && f.offset + width / 2 > half ? { wall: nv.id, offset: f.offset - half } : f;
    setDoor((f) => follow(f, DOOR_WIDTH));
    setWin((f) => follow(f, WINDOW_WIDTH));
  };

  const removeVertex = (id: string) => {
    if (vertices.length <= 3) return;
    const i = vertices.findIndex((v) => v.id === id);
    if (i < 0) return;
    const prevIdx = (i - 1 + vertices.length) % vertices.length;
    const prev = vertices[prevIdx]!;
    const prevLen = segById.get(prev.id)?.length ?? 0;
    const next = vertices
      .filter((v) => v.id !== id)
      .map((v) => {
        if (v.id !== prev.id) return v;
        const { curveBulge: _drop, ...rest } = v;
        return rest;
      });
    if (!commit(next)) return;
    const follow = (f: Fixture): Fixture => (f.wall === id ? { wall: prev.id, offset: f.offset + prevLen } : f);
    setDoor(follow);
    setWin(follow);
  };

  /* ── Pointer dragging ── */

  const toPlan = (e: ReactPointerEvent): Pt | null => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return { x: pt.x, y: pt.y };
  };

  const grab = (key: DragKey) => (e: ReactPointerEvent<SVGElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic or already-ended pointers cannot be captured; moves still arrive while over the handle.
    }
    pointerRef.current = e.pointerId;
    setDrag(key);
  };

  const move = (key: DragKey) => (e: ReactPointerEvent<SVGElement>) => {
    if (drag !== key || pointerRef.current !== e.pointerId) return;
    const p = toPlan(e);
    if (!p) return;
    if (key.startsWith("v:")) {
      moveVertex(key.slice(2), p.x, p.y);
      return;
    }
    if (key.startsWith("b:")) {
      const s = segById.get(key.slice(2));
      if (!s) return;
      const m = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
      // Distance from the chord, measured outward: positive bows the wall out.
      bendWall(s.id, -((p.x - m.x) * s.n.x + (p.y - m.y) * s.n.y));
      return;
    }
    if (key === "door" || key === "window") {
      const near = nearestWall(p, segments);
      if (!near) return;
      const width = key === "door" ? DOOR_WIDTH : WINDOW_WIDTH;
      const desired: Fixture = { wall: near.seg.id, offset: Math.round((near.u - width / 2) / 3) * 3 };
      const other = key === "door" ? openings.window : openings.door;
      const seated = seat(desired, width, key, segments, other);
      if (!seated) return;
      (key === "door" ? setDoor : setWin)({ wall: seated.wall, offset: seated.offsetInches });
    }
  };

  const release = (e: ReactPointerEvent<SVGElement>) => {
    if (pointerRef.current !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    pointerRef.current = null;
    setDrag(null);
  };

  const handlers = (key: DragKey) => ({
    onPointerDown: grab(key),
    onPointerMove: move(key),
    onPointerUp: release,
    onPointerCancel: release,
    onLostPointerCapture: (e: ReactPointerEvent<SVGElement>) => {
      if (pointerRef.current !== e.pointerId) return;
      pointerRef.current = null;
      setDrag((d) => (d === key ? null : d));
    },
  });

  /* ── Keyboard equivalents ── */

  const vertexKeys = (v: Vertex) => (e: KeyboardEvent) => {
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      removeVertex(v.id);
      return;
    }
    const dx = e.key === "ArrowRight" ? SNAP : e.key === "ArrowLeft" ? -SNAP : 0;
    const dy = e.key === "ArrowDown" ? SNAP : e.key === "ArrowUp" ? -SNAP : 0;
    if (!dx && !dy) return;
    e.preventDefault();
    moveVertex(v.id, v.x + dx, v.y + dy);
  };

  const bendKeys = (s: Segment) => (e: KeyboardEvent) => {
    const step = e.key === "ArrowUp" || e.key === "ArrowRight" ? 3 : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -3 : 0;
    if (!step) return;
    e.preventDefault();
    bendWall(s.id, s.bulge === 0 ? Math.sign(step) * 6 : s.bulge + step);
  };

  const fixtureKeys = (kind: "door" | "window") => (e: KeyboardEvent) => {
    const current = kind === "door" ? openings.door : openings.window;
    const other = kind === "door" ? openings.window : openings.door;
    const set = kind === "door" ? setDoor : setWin;
    let next: Fixture | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = { wall: current.wall, offset: current.offsetInches + 6 };
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = { wall: current.wall, offset: current.offsetInches - 6 };
    if (e.key === "Enter" || e.key === " ") {
      const i = segments.findIndex((s) => s.id === current.wall);
      for (let k = 1; k <= segments.length; k++) {
        const s = segments[(i + k) % segments.length]!;
        if (!s.curved) {
          next = { wall: s.id, offset: current.offsetInches };
          break;
        }
      }
    }
    if (!next) return;
    e.preventDefault();
    const seated = seat(next, current.widthInches, kind, segments, other);
    if (seated) set({ wall: seated.wall, offset: seated.offsetInches });
  };

  /* ── Drawing helpers ── */

  const minor = scale * 6 >= 9 ? 6 : 12;
  const majorEvery = minor === 6 ? 12 : 48;
  const b = layout.bounds;
  const gridLines = useMemo(() => {
    const xs: { v: number; major: boolean }[] = [];
    const ys: { v: number; major: boolean }[] = [];
    for (let v = Math.ceil(b.x / minor) * minor; v < b.x + b.w; v += minor) xs.push({ v, major: v % majorEvery === 0 });
    for (let v = Math.ceil(b.y / minor) * minor; v < b.y + b.h; v += minor) ys.push({ v, major: v % majorEvery === 0 });
    return { xs, ys };
  }, [b.x, b.y, b.w, b.h, minor, majorEvery]);

  const doorDraw = useMemo(() => {
    const o = openings.door;
    const s = segById.get(o.wall) ?? segments[0]!;
    const fp = (u: number, v: number) => framePoint(s, u, v);
    const w = o.widthInches;
    const u0 = o.offsetInches;
    const hinge = fp(u0, 0);
    const arc: Pt[] = [];
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * (Math.PI / 2);
      arc.push(fp(u0 + w * Math.sin(a), w * Math.cos(a)));
    }
    return {
      hinge,
      arc,
      leafEnd: fp(u0, w),
      gap: [fp(u0, 0.75), fp(u0 + w, 0.75), fp(u0 + w, -T - 0.75), fp(u0, -T - 0.75)],
      hit: [fp(u0 - 4, -T - 10), fp(u0 + w + 4, -T - 10), fp(u0 + w + 4, w), fp(u0 - 4, w)],
      mid: fp(u0 + w / 2, w * 0.45),
    };
  }, [openings.door, segById, segments]);

  const windowDraw = useMemo(() => {
    const o = openings.window;
    const s = segById.get(o.wall) ?? segments[0]!;
    const fp = (u: number, v: number) => framePoint(s, u, v);
    const u0 = o.offsetInches;
    const u1 = u0 + o.widthInches;
    const spread = 18;
    return {
      frame: [fp(u0, 0), fp(u1, 0), fp(u1, -T), fp(u0, -T)],
      glassA: [fp(u0, -T * 0.66), fp(u1, -T * 0.66)],
      glassB: [fp(u0, -T * 0.33), fp(u1, -T * 0.33)],
      beam: [fp(u0, 0), fp(u1, 0), fp(u1 + spread, DAYLIGHT_DEPTH), fp(u0 - spread, DAYLIGHT_DEPTH)],
      g0: fp((u0 + u1) / 2, 0),
      g1: fp((u0 + u1) / 2, DAYLIGHT_DEPTH),
      hit: [fp(u0 - 4, -T - 12), fp(u1 + 4, -T - 12), fp(u1 + 4, 16), fp(u0 - 4, 16)],
      callout: fp((u0 + u1) / 2, 30),
    };
  }, [openings.window, segById, segments]);

  const dims = `${formatFeetInches(b.w)} × ${formatFeetInches(b.h)}`;
  const area = Math.round(layout.areaInches / 144);
  const fixtureTag = (o: Opening) => `${formatFeetInches(o.offsetInches)} from corner`;
  const wallNo = (id: string) => segments.findIndex((s) => s.id === id) + 1;

  const doorLabel = `Door on wall ${wallNo(openings.door.wall)}, ${formatFeetInches(openings.door.offsetInches)} from its corner. Drag along any straight wall, or use arrow keys to slide and Enter to move to the next wall.`;
  const windowLabel = `Window on wall ${wallNo(openings.window.wall)}, ${formatFeetInches(openings.window.offsetInches)} from its corner. Drag along any straight wall, or use arrow keys to slide and Enter to move to the next wall.`;

  /** Which walls light up while something is dragged. */
  const activeWalls = useMemo(() => {
    const set = new Set<string>();
    if (!drag) return set;
    if (drag.startsWith("b:")) set.add(drag.slice(2));
    if (drag.startsWith("v:")) {
      const i = vertices.findIndex((v) => v.id === drag.slice(2));
      if (i >= 0) {
        set.add(vertices[i]!.id);
        set.add(vertices[(i - 1 + vertices.length) % vertices.length]!.id);
      }
    }
    if (drag === "door") set.add(openings.door.wall);
    if (drag === "window") set.add(openings.window.wall);
    return set;
  }, [drag, vertices, openings]);

  const callout = (() => {
    if (!drag) return null;
    if (drag === "door") return { text: `Door · ${fixtureTag(openings.door)}`, at: doorDraw.mid };
    if (drag === "window") return { text: `Window · ${fixtureTag(openings.window)}`, at: windowDraw.callout };
    if (drag.startsWith("b:")) {
      const s = segById.get(drag.slice(2));
      if (!s) return null;
      const text = s.curved && s.radius
        ? `R ${formatFeetInches(s.radius)} · arc ${formatFeetInches(s.length)}`
        : `Straight · ${formatFeetInches(s.length)}`;
      return { text, at: { x: s.mid.x + s.n.x * px(46), y: s.mid.y + s.n.y * px(46) } };
    }
    const i = vertices.findIndex((v) => v.id === drag.slice(2));
    const v = vertices[i];
    const prev = segments[(i - 1 + segments.length) % segments.length];
    const cur = segments[i];
    if (!v || !prev || !cur) return null;
    const inward = { x: prev.n.x + cur.n.x, y: prev.n.y + cur.n.y };
    const k = Math.hypot(inward.x, inward.y) || 1;
    return {
      text: `${wallLabel(prev)} · ${wallLabel(cur)}`,
      at: { x: v.x + (inward.x / k) * px(52), y: v.y + (inward.y / k) * px(52) },
    };
  })();

  const skippedNotes = layout.skipped
    .filter((s, i, all) => all.findIndex((x) => x.category === s.category) === i)
    .filter((s) => !layout.placed.some((p) => p.item.category === s.category))
    // Bed, desk and chair are reported by the status bar above the plan.
    .filter((s) => !OWNED_KEYS.some((k) => CATEGORY_OF[k] === s.category))
    .map((s) => {
      const cat = CATEGORY_LABEL[s.category].toLowerCase();
      switch (s.reason) {
        case "budget":
          return `No ${cat} fits what is left of the budget.`;
        case "space":
          return `No wall has room for a ${cat} in this shape.`;
        case "style":
          return `${style} has no ${cat} in the catalog yet.`;
        case "no_surface":
          return `Nothing to stand a ${cat} on.`;
      }
    });

  const walk = walkability(clearance, layout);
  const allNotes = [...skippedNotes, ...zoneNotes(layout, money)];

  const hitR = px(22);
  const canSplit = vertices.length < 32;

  return (
    <section
      ref={sectionRef}
      id="architect"
      aria-labelledby="architect-title"
      className="relative mx-auto max-w-[1440px] scroll-mt-20 px-4 pb-28 sm:px-8 lg:pb-36"
    >
      {/* Specification sheet: budget, room, what you already own. Plan first, browse second. */}
      <div
        id="plan"
        data-plan-bar
        role="group"
        aria-label="Plan my room, specification no. 01"
        className="scroll-mt-20 border border-ink"
      >
        <div className="flex items-baseline justify-between gap-4 border-b border-ink bg-surface px-4 py-2.5 font-mono text-[11.5px] sm:px-5">
          <span className="whitespace-nowrap text-ink">SPECIFICATION NO. 01</span>
          <span className="flex items-baseline gap-4">
            <span className="text-muted max-lg:hidden">Plan first, browse second</span>
            <button
              type="button"
              data-start-over
              onClick={startOver}
              className="-my-2.5 flex h-11 items-center text-[12.5px] whitespace-nowrap text-muted underline underline-offset-4 transition-colors duration-200 hover:text-ink"
            >
              Start over
            </button>
          </span>
        </div>
        {replaced && (
          <div
            data-undo-banner
            role="status"
            className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-accent bg-surface px-4 py-2.5 sm:px-5"
          >
            <p className="min-w-0 flex-1 basis-[16rem] text-[13px] leading-[1.5]">
              {replaced.text} <span className="text-muted">Your previous room is saved for one tap.</span>
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                data-undo-load
                onClick={undoReplace}
                className="h-11 rounded-full bg-accent px-5 text-[13.5px] font-semibold text-[#F5F2EB] transition-[filter] duration-200 hover:brightness-110"
              >
                Undo
              </button>
              <button
                type="button"
                aria-label="Dismiss"
                onClick={() => setReplaced(null)}
                className="grid size-11 place-items-center text-[18px] leading-none text-muted hover:text-ink"
              >
                ×
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-12">
          <div className="border-b border-ink p-4 sm:p-5 lg:col-span-3 lg:border-r lg:border-b-0">
            <p className="font-serif text-[clamp(2.4rem,4vw,3.4rem)] leading-[0.9] tracking-[-0.04em]">
              Plan <em className="italic">my room</em>
            </p>
            <p className="mt-3 max-w-[30ch] text-[13px] leading-[1.6] text-muted">
              Four lines to fill in. The plan below redraws as you go.
            </p>
          </div>

          <div className="border-b border-ink p-4 sm:p-5 lg:col-span-4 lg:border-r lg:border-b-0">
            <label htmlFor="plan-budget" className="font-mono text-[11.5px] text-muted">
              A. Budget cap
            </label>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-3">
              <div className="flex h-12 w-[148px] items-center border border-ink px-3 focus-within:border-accent focus-within:shadow-[inset_0_-2px_0_var(--accent)]">
                <span aria-hidden className="font-mono text-[18px] text-muted">
                  $
                </span>
                <input
                  id="plan-budget"
                  data-plan-budget
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={budgetText ? Number(budgetText).toLocaleString("en-US") : ""}
                  onChange={(e) => typeBudget(e.target.value)}
                  onBlur={() => changeBudget(Number(budgetText) || DEFAULT_BUDGET)}
                  onKeyDown={(e) => e.key === "Enter" && changeBudget(Number(budgetText) || DEFAULT_BUDGET)}
                  aria-describedby="plan-budget-hint"
                  className="ml-1 w-full min-w-0 bg-transparent font-mono text-[20px] tracking-[-0.02em] tabular-nums outline-none focus-visible:outline-none"
                />
              </div>
              <Chips
                group="budget"
                label="Quick picks"
                hideLabel
                options={[...QUICK_BUDGETS, ...(advanced ? ADVANCED_BUDGETS : [])].map((v) => ({ value: v, label: money(v) }))}
                value={budget}
                onChange={changeBudget}
              />
            </div>
            <p id="plan-budget-hint" className="mt-3 font-mono text-[11.5px] leading-[1.6] text-muted tabular-nums">
              A bed, desk and chair start at {money(leanestEssentials(style, owned))}. Excludes tax and shipping.
            </p>
          </div>

          <div className="border-b border-ink p-4 sm:p-5 lg:col-span-2 lg:border-r lg:border-b-0">
            <p className="font-mono text-[11.5px] text-muted">B. Room</p>
            <p data-plan-dims className="mt-3 font-mono text-[18px] leading-[1.25] tracking-[-0.02em] tabular-nums">
              {dims}
            </p>
            <p className="mt-1 font-mono text-[11.5px] text-muted tabular-nums">
              {area} sq ft · {segments.length} walls
            </p>
            <a href="#architect-plan-wrap" className="mt-2 inline-flex min-h-8 items-center text-[12.5px] text-muted underline underline-offset-4 hover:text-ink">
              Edit on the plan
            </a>
          </div>

          <div className="p-4 sm:p-5 lg:col-span-3">
            <p className="font-mono text-[11.5px] text-muted">C. Already own</p>
            <div role="group" aria-label="Pieces you already own" className="mt-3 flex flex-wrap gap-1.5">
              {OWNED_KEYS.map((k) => {
                const on = owned.includes(k);
                return (
                  <button
                    key={k}
                    type="button"
                    data-owned={k}
                    aria-pressed={on}
                    onClick={() => toggleOwned(k)}
                    className={`h-11 rounded-full border px-4 text-[13px] font-medium whitespace-nowrap transition-colors duration-200 ${
                      on ? "border-accent text-accent" : "border-line text-muted hover:border-ink hover:text-ink"
                    }`}
                  >
                    {on ? "✓ " : ""}Already own {OWNED_LABEL[k]}
                  </button>
                );
              })}
            </div>
            <p className="mt-3 text-[12.5px] leading-[1.6] text-muted">Owned pieces take floor space at $0.</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-ink px-4 sm:px-5">
          <button
            type="button"
            data-plan-advanced
            aria-pressed={advanced}
            onClick={() => setAdvanced((a) => !a)}
            className="flex h-11 items-center gap-2 font-mono text-[12px] text-muted transition-colors duration-200 hover:text-ink"
          >
            <span aria-hidden className="grid size-5 place-items-center border border-current leading-none">
              {advanced ? "−" : "+"}
            </span>
            D. Advanced
          </button>
          <p className="text-[12.5px] leading-[1.6] text-muted">
            {advanced
              ? "$4k+ budgets, curved walls and wall splitting are on."
              : "Adds $4k+ budgets, curved walls and wall splitting."}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-10 pt-12 lg:grid-cols-12 lg:gap-12 lg:pt-16">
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
            Shape the walls until they match yours, L-wings, bay walls and curves included. Slide the door and the
            window to where they really are. The plan refurnishes itself as you go, and nothing lands in a door swing.
          </p>

          <div className="mt-8 flex items-baseline gap-3 border-y border-line py-4">
            <span className="text-[12.5px] text-muted">Floor</span>
            <span aria-live="polite" className="font-mono text-[22px] tracking-[-0.02em] tabular-nums">
              {area} sq ft
            </span>
            <span className="ml-auto text-right font-mono text-[12px] text-muted tabular-nums">
              {segments.length} walls · {dims}
            </span>
          </div>

          <div className="mt-7 flex flex-col gap-6">
            <Chips
              group="shape"
              label="Room shape"
              options={[
                ...ROOM_PRESETS.map((p) => ({ value: p.key as RoomPreset["key"] | "custom", label: p.label })),
                ...(activePreset === "custom" ? [{ value: "custom" as const, label: "Custom" }] : []),
              ]}
              value={activePreset}
              onChange={applyPreset}
            />
            <Chips
              group="style"
              label="Style"
              options={[{ value: "Any" as const, label: "Any" }, ...STYLES.map((s) => ({ value: s, label: s }))]}
              value={style}
              onChange={changeStyle}
            />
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
            <motion.button
              ref={stepInRef}
              type="button"
              data-step-inside
              onClick={() => setInside(true)}
              onPointerEnter={() => void loadFirstPerson()}
              onFocus={() => void loadFirstPerson()}
              whileTap={{ scale: 0.95 }}
              className="group flex h-11 items-center gap-2 rounded-full border border-ink px-5 text-[13.5px] font-semibold transition-colors duration-200 hover:bg-ink hover:text-canvas"
            >
              <span aria-hidden className="relative grid size-4 place-items-center">
                <span className="absolute inset-0 rounded-[2px] border border-current" />
                <span className="size-1.5 rounded-full bg-accent" />
              </span>
              Step Inside (1st Person)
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
            Drag any corner in 6-inch steps and slide the door or window along any straight wall.
            {advanced
              ? " Tap the + beside a wall's length to split it for an alcove or a wing, and pull the round handle on a wall to bend it into a curve."
              : " Turn on Advanced above to split walls and bend curves."}{" "}
            Keyboard: Tab to a handle and use the arrow keys; Delete removes a corner.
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
            <div className="flex min-h-14 items-center justify-between gap-3 border-b border-line px-4 py-1.5 sm:px-5">
              <button
                type="button"
                role="switch"
                aria-checked={overlayOn}
                data-clearance-toggle
                onClick={() => setOverlayPref(!overlayOn)}
                className="flex h-11 shrink-0 items-center gap-2.5 rounded-full border border-ink px-4 text-[13px] font-semibold transition-colors duration-200 hover:bg-surface aria-checked:bg-ink aria-checked:text-canvas"
              >
                <span aria-hidden className={`size-2 rounded-full ${overlayOn ? "bg-accent" : "border border-current"}`} />
                Clearance Overlay
                <span className="inline-block w-[3ch] text-left font-mono text-[11px] font-normal">{overlayOn ? "On" : "Off"}</span>
              </button>
              <p
                data-clearance-summary
                aria-live="polite"
                className={`min-w-0 text-right font-mono text-[11px] leading-[1.45] tabular-nums transition-opacity duration-200 ${overlayOn ? "opacity-100" : "opacity-40"}`}
              >
                <span className={clearance.pinchCount ? "text-accent" : "text-muted"}>
                  {clearance.pinchCount ? `${clearance.pinchCount} tight` : "No pinch"}
                </span>
                <br />
                <span className="text-muted">
                  {clearance.tightest === null ? "no walkway" : `tightest ${clearance.tightest}″`}
                </span>
              </p>
            </div>
            <div
              data-delta-readout
              data-cause={lastFit.cause}
              aria-live="polite"
              className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 border-b border-line px-4 py-1.5 font-mono text-[11.5px] tabular-nums sm:px-5"
            >
              {lastFit.delta ? (
                <>
                  <span className="text-muted">{lastFit.cause}:</span>
                  {deltaBadges(lastFit.delta, money).map((b) => (
                    <span
                      key={b.text}
                      data-delta-badge={b.tone}
                      className={`rounded-full border px-2.5 py-0.5 ${b.tone === "good" ? "border-ink bg-ink text-canvas" : "border-dashed border-accent text-accent"}`}
                    >
                      {b.text}
                    </span>
                  ))}
                  {deltaBadges(lastFit.delta, money).length === 0 && <span className="text-muted">no change in cost or walkway</span>}
                  <span className="ml-auto text-muted">
                    {money(layout.total)} · {clearance.tightest === null ? "no walkway" : `${clearance.tightest}″ tightest`}
                  </span>
                </>
              ) : (
                <span className="text-muted">Mark a piece as owned or swap one to see what it frees.</span>
              )}
            </div>
            <p className="border-b border-line px-4 py-2 font-mono text-[11px] leading-[1.5] text-muted sm:px-5">
              Terracotta: under {PINCH_BELOW}″ · Ink line: {COMFORT_FROM}″ or more · Door swing {clearance.door?.radius ?? 30}″
            </p>
            <div
              data-plan-status
              data-tone={status.tone}
              role="status"
              aria-live="polite"
              className={`border-b px-4 py-3 sm:px-5 ${status.tone === "warn" ? "border-accent" : "border-line"}`}
            >
              <p className="flex items-start gap-2.5 font-mono text-[12px] leading-[1.6] tabular-nums">
                <span
                  aria-hidden
                  className={`mt-[7px] size-1.5 shrink-0 rounded-full ${status.tone === "warn" ? "bg-accent" : "bg-ink"}`}
                />
                <span data-fit-pieces>{status.text}</span>
              </p>
              <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1.5 pl-4 font-mono text-[11.5px] leading-[1.5] tabular-nums">
                <dt className="text-muted">Budget</dt>
                <dd data-fit-budget data-tone={status.budget.tone} className="min-w-0">
                  <span className={`inline-block rounded-full border px-2.5 py-0.5 ${PILL[status.budget.tone === "ok" ? "clear" : "pinch"]}`}>
                    {status.budget.text}
                  </span>
                  <span className="ml-2 text-muted">excl. tax and shipping</span>
                </dd>
                <dt className="text-muted">Walkability</dt>
                <dd data-fit-walkability data-tone={walk.tone} className="min-w-0">
                  <span className={`inline-block max-w-full rounded-full border px-2.5 py-0.5 ${PILL[walk.tone]}`}>{walk.label}</span>
                  <span className="mt-1 block font-sans text-[12.5px] leading-[1.5] text-muted">{walk.note}</span>
                </dd>
              </dl>
              {status.detail && <p className="mt-1.5 pl-4 text-[13px] leading-[1.55] text-accent">{status.detail}</p>}
              {loadedFrom && (
                <p data-plan-loaded className="mt-1.5 pl-4 font-mono text-[11.5px] leading-[1.6] text-muted">
                  Started from {loadedFrom}, tested against your {money(budget)} cap.
                </p>
              )}
            </div>
            {(layout.overBy > 0 && rescuePlan && bought.length > 0) || rescueLive ? (
              <div
                data-budget-rescue
                data-state={layout.overBy > 0 ? "over" : "fitted"}
                className="mx-4 my-3 border border-accent px-3.5 py-3 sm:mx-5"
              >
                {layout.overBy > 0 && rescuePlan ? (
                  <>
                    <p className="font-mono text-[12.5px] leading-[1.5] tabular-nums text-accent" data-rescue-over>
                      Over budget by {money(layout.overBy)}
                    </p>
                    <p className="mt-1 text-[12.5px] leading-[1.55] text-muted">
                      {rescuePlan.reached
                        ? `${rescuePlan.swaps.length} ${rescuePlan.swaps.length === 1 ? "swap" : "swaps"} to ${money(rescuePlan.after)}. Items you own stay put${rescuePlan.verifiedReplaced === 0 ? " and verified links stay linked" : ""}.`
                        : rescuePlan.swaps.length
                          ? `No set of swaps reaches your ${money(budget)} cap. The cheapest valid plan comes to ${money(rescuePlan.after)}. Items you own stay put.`
                          : "No cheaper same-category piece fits this floorplan. Raise the cap or mark a piece as owned."}
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
                      <button
                        type="button"
                        data-rescue-apply
                        data-reached={rescuePlan.reached}
                        disabled={rescuePlan.swaps.length === 0}
                        onClick={autoFit}
                        className="h-11 w-full rounded-full bg-accent px-5 text-[13.5px] font-semibold text-[#F5F2EB] transition-[filter,opacity] duration-200 hover:brightness-110 disabled:pointer-events-none disabled:opacity-35 sm:w-auto"
                      >
                        {rescuePlan.swaps.length === 0
                          ? "No cheaper swaps fit"
                          : rescuePlan.reached
                            ? `Auto-Fit Under ${money(budget)}`
                            : `Apply cheapest swaps · ${money(rescuePlan.after)}`}
                      </button>
                      {!rescuePlan.reached && rescuePlan.swaps.length > 0 && (
                        <p data-rescue-shortfall className="font-mono text-[12.5px] leading-[1.4] tabular-nums text-accent">
                          {money(rescuePlan.after - budget)} over your {money(budget)} cap
                        </p>
                      )}
                    </div>
                  </>
                ) : (
                  rescue && (
                    <>
                      <p className="font-mono text-[12.5px] leading-[1.5] tabular-nums" data-rescue-done>
                        <span className="text-accent">✓</span> {money(rescue.before)} → {money(layout.total)} · {money(layout.remaining)} under your {money(budget)} cap
                      </p>
                      <ul className="mt-2 border-t border-line">
                        {rescue.swaps.map((s) => (
                          <li
                            key={s.from.id}
                            className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 border-b border-line py-1.5 text-[12.5px]"
                          >
                            <span className="min-w-0 truncate text-muted line-through decoration-muted/60">
                              {s.from.brand} {s.from.name}
                            </span>
                            <span className="font-mono tabular-nums text-accent">−{money(s.saved)}</span>
                            <span className="min-w-0 truncate">
                              <span aria-hidden className="text-muted">→ </span>
                              {s.to.brand} {s.to.name}
                              {isVerified(s.to) ? "" : " · estimate"}
                            </span>
                            <span className="font-mono tabular-nums text-muted">{money(s.to.price)}</span>
                          </li>
                        ))}
                      </ul>
                      <p data-rescue-clearance className="mt-2 font-mono text-[11.5px] leading-[1.55] tabular-nums text-muted">
                        {clearance.pinchCount ? `${clearance.pinchCount} tight` : "No pinch"}
                        {clearance.tightest === null ? " · no walkway" : ` · tightest ${clearance.tightest}″`}
                        {clearance.door?.blockedBy.length ? " · door swing blocked" : " · door swing clear"}
                      </p>
                      <button
                        type="button"
                        data-rescue-undo
                        onClick={undoAutoFit}
                        className="mt-2.5 h-11 w-full rounded-full border border-ink px-5 text-[13.5px] font-semibold transition-colors duration-200 hover:bg-ink hover:text-canvas"
                      >
                        Undo Swaps
                      </button>
                    </>
                  )
                )}
              </div>
            ) : null}
            {room.lighting === "night" && !layout.placed.some((p) => p.item.category === "lighting") && (
              <p
                data-lamp-note
                role="status"
                className="border-b border-line px-4 py-2 font-mono text-[11.5px] leading-[1.5] text-muted sm:px-5"
              >
                No task or floor lamp placed yet — add a lamp to preview warm 2700K zones
              </p>
            )}
            <div id="architect-plan-wrap" className="scroll-mt-[92px]">
            <p data-plan-instructions className="border-b border-line px-4 py-2 font-mono text-[11.5px] leading-[1.5] text-muted sm:px-5">
              Drag any corner in 6″ steps. Slide the door or window along a wall.
            </p>
            <svg
              ref={svgRef}
              id="architect-plan"
              data-architect-plan
              data-walls={segments.length}
              viewBox={`${VB_X} ${VB_Y} ${VB_W} ${VB_H}`}
              className={`mx-auto block aspect-square max-h-[calc(100svh-150px)] w-full select-none ${drag ? "cursor-grabbing" : ""}`}
              role="group"
              aria-label={`Floor plan, ${segments.length} walls, ${area} square feet, with ${layout.placed.length} pieces of furniture`}
            >
              <defs>
                <pattern id={`dots-${uid}`} width={12} height={12} patternUnits="userSpaceOnUse">
                  <circle cx={0} cy={0} r={px(1)} className="fill-muted" opacity={0.35} />
                </pattern>
                <pattern id="rug-hatch" width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <line x1={0} y1={0} x2={0} y2={6} className="stroke-muted" strokeWidth={0.6} vectorEffect="non-scaling-stroke" opacity={0.5} />
                </pattern>
                <clipPath id={`room-${uid}`}>
                  <path d={path} />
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

              {/* Walls (poché): a stroke twice the wall thickness, its inner half covered by the floor. */}
              <path d={path} fill="none" style={{ stroke: "var(--plan-ink)" }} strokeWidth={T * 2} strokeLinejoin="miter" strokeMiterlimit={6} />
              <path d={path} style={{ fill: "var(--room-floor)", transition: "fill 900ms var(--ease-editorial)" }} />
              <g clipPath={`url(#room-${uid})`}>
                {gridLines.xs.map((g) => (
                  <line
                    key={`x${g.v}`}
                    x1={g.v}
                    y1={b.y}
                    x2={g.v}
                    y2={b.y + b.h}
                    className="stroke-line"
                    strokeWidth={g.major ? 1 : 0.5}
                    opacity={g.major ? 1 : 0.7}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {gridLines.ys.map((g) => (
                  <line
                    key={`y${g.v}`}
                    x1={b.x}
                    y1={g.v}
                    x2={b.x + b.w}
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
                {/* 2700K pools: one per placed lamp, warm by night only */}
                <defs>
                  <radialGradient id={`lamp-${uid}`}>
                    <stop offset="0" style={{ stopColor: "var(--lamp-glow)" }} />
                    <stop offset="0.45" style={{ stopColor: "var(--lamp-glow)", stopOpacity: 0.35 }} />
                    <stop offset="1" style={{ stopColor: "var(--lamp-glow)", stopOpacity: 0 }} />
                  </radialGradient>
                </defs>
                {layout.placed
                  .filter((p) => p.item.category === "lighting")
                  .map((p) => (
                    <circle
                      key={`pool-${p.item.id}`}
                      data-lamp-pool={p.item.id}
                      className="lamp-pool"
                      cx={p.box.cx}
                      cy={p.box.cy}
                      r={p.item.mount === "floor" ? 66 : 38}
                      fill={`url(#lamp-${uid})`}
                    />
                  ))}
                {/* Door swing clearance */}
                <polygon points={poly([doorDraw.hinge, ...doorDraw.arc])} className="fill-ink" opacity={overlayOn ? 0 : 0.05} />
              </g>

              {/* Furniture */}
              <AnimatePresence>
                {[...layout.placed]
                  .map((p, i) => ({ p, n: i + 1 }))
                  .sort((a, c) => order(a.p) - order(c.p))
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

              {/* Clearance heatmap */}
              {overlayOn && <ClearanceLayer map={clearance} placed={layout.placed} bounds={b} clip={`room-${uid}`} px={px} />}

              {/* Bend guide: the straight chord behind a curving wall. */}
              {segments
                .filter((s) => s.curved && activeWalls.has(s.id))
                .map((s) => (
                  <line
                    key={`chord-${s.id}`}
                    x1={s.a.x}
                    y1={s.a.y}
                    x2={s.b.x}
                    y2={s.b.y}
                    className="stroke-accent"
                    strokeWidth={0.75}
                    strokeDasharray="4 4"
                    vectorEffect="non-scaling-stroke"
                    pointerEvents="none"
                  />
                ))}

              {/* Window */}
              <g>
                <polygon
                  points={poly(windowDraw.frame)}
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
                <polygon points={poly(doorDraw.gap)} className="fill-canvas" />
                <polyline
                  points={poly(doorDraw.arc)}
                  fill="none"
                  className={drag === "door" ? "stroke-accent" : "stroke-ink"}
                  strokeWidth={0.75}
                  strokeDasharray="3 3"
                  opacity={overlayOn ? 0 : 1}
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

              {/* Wall lengths */}
              {segments.map((s) => (
                <WallTag key={`tag-${s.id}`} s={s} active={activeWalls.has(s.id)} px={px} />
              ))}

              {/* Fixture hit areas */}
              <polygon
                data-handle="door"
                role="button"
                tabIndex={0}
                aria-label={doorLabel}
                points={poly(doorDraw.hit)}
                fill="transparent"
                className={drag === "door" ? "cursor-grabbing" : "cursor-grab"}
                style={{ touchAction: "none" }}
                onKeyDown={fixtureKeys("door")}
                {...handlers("door")}
              />
              <polygon
                data-handle="window"
                role="button"
                tabIndex={0}
                aria-label={windowLabel}
                points={poly(windowDraw.hit)}
                fill="transparent"
                className={drag === "window" ? "cursor-grabbing" : "cursor-grab"}
                style={{ touchAction: "none" }}
                onKeyDown={fixtureKeys("window")}
                {...handlers("window")}
              />

              {/* Split handles: a + beside each wall's length tag. */}
              {canSplit && advanced &&
                segments
                  .filter((s) => s.chord >= 24)
                  .map((s) => {
                    const at = tagGeometry(s, px).plus;
                    return (
                      <g
                        key={`split-${s.id}`}
                        data-handle="split"
                        data-wall={s.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`Split wall ${segments.indexOf(s) + 1} at its midpoint to add a corner`}
                        className="group cursor-copy outline-none"
                        onClick={() => splitWall(s.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            splitWall(s.id);
                          }
                        }}
                        style={{ opacity: drag ? 0.25 : 1 }}
                      >
                        <circle cx={at.x} cy={at.y} r={px(16)} fill="transparent" />
                        <circle
                          cx={at.x}
                          cy={at.y}
                          r={px(7.5)}
                          className="fill-canvas stroke-line transition-colors duration-200 group-hover:stroke-accent group-focus-visible:stroke-accent"
                          strokeWidth={1}
                          vectorEffect="non-scaling-stroke"
                        />
                        <path
                          d={`M ${at.x - px(3.5)} ${at.y} H ${at.x + px(3.5)} M ${at.x} ${at.y - px(3.5)} V ${at.y + px(3.5)}`}
                          className="stroke-muted transition-colors duration-200 group-hover:stroke-accent group-focus-visible:stroke-accent"
                          strokeWidth={1.25}
                          vectorEffect="non-scaling-stroke"
                        />
                      </g>
                    );
                  })}

              {/* Bend handles: a round node on the middle of every wall. */}
              {segments.map((s, i) => {
                if (!advanced && !s.curved) return null;
                const key = `b:${s.id}`;
                const on = drag === key;
                const at = { x: s.mid.x - s.n.x * (T / 2), y: s.mid.y - s.n.y * (T / 2) };
                return (
                  <g key={key}>
                    <circle
                      data-handle="bend"
                      data-wall={s.id}
                      role="slider"
                      tabIndex={0}
                      aria-label={`Curve of wall ${i + 1}. Drag out or in to bend it; arrow keys bend in 3-inch steps.`}
                      aria-valuemin={-Math.floor(s.chord / 2)}
                      aria-valuemax={Math.floor(s.chord / 2)}
                      aria-valuenow={s.bulge}
                      aria-valuetext={
                        s.curved && s.radius ? `Radius ${formatFeetInches(s.radius)}, arc ${formatFeetInches(s.length)}` : "Straight"
                      }
                      cx={at.x}
                      cy={at.y}
                      r={px(14)}
                      fill="transparent"
                      className={on ? "cursor-grabbing" : "cursor-grab"}
                      style={{ touchAction: "none" }}
                      onKeyDown={bendKeys(s)}
                      {...handlers(key)}
                    />
                    <circle
                      pointerEvents="none"
                      cx={at.x}
                      cy={at.y}
                      r={px(on ? 6 : 4.5)}
                      className={on ? "fill-accent" : s.curved ? "fill-ink stroke-canvas" : "fill-canvas stroke-ink"}
                      strokeWidth={1.25}
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                );
              })}

              {/* Corner nodes */}
              {vertices.map((v, i) => {
                const key = `v:${v.id}`;
                const on = drag === key;
                const s = px(on ? 13 : 11);
                return (
                  <g key={key}>
                    <circle
                      data-handle="vertex"
                      data-vertex={v.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`Corner ${i + 1}, ${formatFeetInches(v.x)} across and ${formatFeetInches(v.y)} down. Drag or use arrow keys to move it in 6-inch steps${vertices.length > 3 ? "; Delete removes it" : ""}.`}
                      cx={v.x}
                      cy={v.y}
                      r={hitR}
                      fill="transparent"
                      className={on ? "cursor-grabbing" : "cursor-move"}
                      style={{ touchAction: "none" }}
                      onKeyDown={vertexKeys(v)}
                      onDoubleClick={() => removeVertex(v.id)}
                      {...handlers(key)}
                    />
                    <motion.rect
                      pointerEvents="none"
                      initial={false}
                      animate={{ x: v.x - s / 2, y: v.y - s / 2, width: s, height: s }}
                      transition={{ type: "spring", stiffness: 520, damping: 34 }}
                      className={on ? "fill-accent stroke-canvas" : "fill-canvas stroke-ink"}
                      strokeWidth={1.5}
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                );
              })}

              {/* Live drag callout */}
              <AnimatePresence>
                {callout && (
                  <motion.g
                    key="callout"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    pointerEvents="none"
                  >
                    {(() => {
                      const fs = px(11.5);
                      const bw = callout.text.length * fs * 0.62 + px(16);
                      const bh = fs + px(12);
                      const x = clamp(callout.at.x - bw / 2, VB_X + px(4), VB_X + VB_W - bw - px(4));
                      const y = clamp(callout.at.y - bh / 2, VB_Y + px(4), VB_Y + VB_H - bh - px(4));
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
                            {callout.text}
                          </text>
                        </g>
                      );
                    })()}
                  </motion.g>
                )}
              </AnimatePresence>
            </svg>
            </div>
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
          <p data-zone-readout className="mt-3 font-mono text-[12px] leading-[1.6] text-muted tabular-nums">
            {zoneReadout(layout)}
          </p>
          <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 font-mono text-[13px] tabular-nums">
            <dt className="text-muted">Total</dt>
            <dd className="text-right text-[18px]">{money(layout.total)}</dd>
            <dt className="text-muted">Budget cap</dt>
            <dd className="text-right">{money(layout.budget)}</dd>
            <dt className="text-muted">{layout.overBy > 0 ? "Over by" : "Left over"}</dt>
            <dd className={`text-right ${layout.overBy > 0 ? "text-accent" : ""}`}>{money(layout.overBy > 0 ? layout.overBy : layout.remaining)}</dd>
          </dl>
          {allNotes.length > 0 && (
            <ul data-zone-notes className="mt-6 flex flex-col gap-1.5 border-t border-line pt-4 text-[13px] leading-[1.5] text-muted">
              {allNotes.map((n) => (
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
              items={bought.map((p) => p.item)}
              cap={budget}
              options={{ style, sameFootprint: true }}
              note={`Swaps pieces for cheaper ones in the same category${style === "Any" ? " and a shared style" : `, all ${style}`}, each inside its old footprint. A bed, desk or chair is only ever swapped, never dropped.`}
              onApply={applySwaps}
            />
          </div>
        </div>

        <ol data-architect-list className="self-start border-t border-line lg:col-span-8">
          <AnimatePresence initial={false}>
            {layout.placed.map((p, i) => {
              if (p.owned) return <OwnedRow key={p.item.id} p={p} index={i + 1} />;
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
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11.5px] text-muted tabular-nums">
                        <span data-item-dims>{dimensionsOf(p.item)}{p.onTopOf ? " · on top" : ""}</span>
                        <MountChip item={p.item} />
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
                  <RetailLink
                    href={p.item.affiliateUrl}
                    retail={p.item.retail}
                    productName={`${p.item.brand} ${p.item.name}`}
                    className="grid h-11 shrink-0 place-items-center rounded-full border border-line px-3 text-[12.5px] font-medium transition-colors duration-200 hover:border-ink max-sm:px-2 max-sm:text-[11px]"
                  />
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ol>
      </div>

      <AnimatePresence>
        {inside && (
          <RoomFirstPersonView
            key="first-person"
            layout={layout}
            style={style}
            onExit={() => {
              setInside(false);
              requestAnimationFrame(() => stepInRef.current?.focus({ preventScroll: true }));
            }}
          />
        )}
      </AnimatePresence>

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

/** A piece the person already owns: drawn on the plan at a stand-in size, never for sale. */
function OwnedRow({ p, index }: { p: PlacedItem; index: number }) {
  const label = OWNED_LABEL[(OWNED_KEYS.find((k) => CATEGORY_OF[k] === p.item.category) ?? "bed") as OwnedKey];
  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      transition={SPRING}
      data-owned-row={label.toLowerCase()}
      className="relative flex items-center gap-3 border-b border-line py-3 sm:gap-4"
    >
      <span className="w-6 shrink-0 font-mono text-[12px] text-muted tabular-nums max-sm:hidden">{String(index).padStart(2, "0")}</span>
      <span
        aria-hidden
        className="flex size-16 shrink-0 flex-col justify-between rounded-[3px] border border-dashed border-ink bg-surface p-1.5"
      >
        <span className="font-mono text-[9px] leading-none text-muted tabular-nums">No. {String(index).padStart(2, "0")}</span>
        <span className="font-serif text-[15px] leading-[0.9] tracking-[-0.02em] italic">{label}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14.5px] font-semibold">Your {label.toLowerCase()}</span>
        <span className="mt-0.5 block truncate font-mono text-[11.5px] text-muted tabular-nums">$0 · already own</span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11.5px] text-muted tabular-nums">
          <span data-item-dims>{dimensionsOf(p.item)} stand-in</span>
          <span className="inline-flex h-[18px] items-center rounded-full border border-ink px-2 text-[10.5px] leading-none text-ink">
            Owned
          </span>
        </span>
      </span>
    </motion.li>
  );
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
      className="fixed inset-x-0 bottom-0 z-[70] max-h-[min(78svh,calc(100svh-96px))] overflow-y-auto overscroll-contain rounded-t-[18px] border border-b-0 border-glass-edge bg-glass p-4 pb-[max(20px,env(safe-area-inset-bottom))] text-ink shadow-lift backdrop-blur-2xl backdrop-saturate-150 sm:right-6 sm:bottom-6 sm:left-auto sm:w-[360px] sm:rounded-[18px] sm:border-b sm:p-5 sm:pb-5"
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
        <p className="font-mono text-[11px] text-muted tabular-nums">{dimensionsOf(item)}</p>
      </div>
      <div className="mt-2">
        <MountChip item={item} />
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
        <RetailLink
          href={item.affiliateUrl}
          retail={item.retail}
          productName={`${item.brand} ${item.name}`}
          className="flex h-11 items-center justify-center rounded-full border border-line text-[14px] font-medium transition-colors duration-200 hover:border-ink hover:bg-ink hover:text-canvas"
        />
      </div>
    </motion.div>
  );
}
