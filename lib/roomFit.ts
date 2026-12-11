import {
  rectangleVertices,
  generateRoom,
  framePoint,
  DOOR_WIDTH,
  WINDOW_WIDTH,
  type OwnedKey,
  type PlacedItem,
  type Pt,
  type Rect,
  type RoomLayout,
  type SizeTier,
  type ZoneTrim,
} from "@/lib/roomEngine";

/**
 * How a room is furnished scales with its floor area (the engine plans it, this names it):
 *  - compact, under 140 sq ft: one tight perimeter, a work zone and a sleep zone;
 *  - medium, 140–260 sq ft: adds a grounded area rug and a lounge corner, and from 220 sq ft that lounge floats as an island;
 *  - large, over 260 sq ft: an open studio of three zones, with the lounge island in the middle.
 * An island keeps 30″ of clear floor on every side and sits square to the room's dominant wall angle.
 */
export { COMPACT_BELOW_SQFT, ISLAND_FROM_SQFT, ISLAND_WALKWAY, LARGE_ABOVE_SQFT, sizeTier } from "@/lib/roomEngine";
import type { Style } from "@/data/catalog";

/** A walkway narrower than this is a gap between pieces, not a way through. */
const MIN_PASSAGE = 18;

export interface Footprint {
  widthFt: number;
  lengthFt: number;
}

/** The door and window the drafting sheet gives a plain rectangle: door near the south-east corner, window on the north wall. */
export function rectangleOpenings(widthFt: number) {
  const W = widthFt * 12;
  return {
    door: { wall: "se", offset: W - 18 - DOOR_WIDTH },
    window: { wall: "nw", offset: 50 },
  };
}

export interface FitSpec extends Footprint {
  style: Style | "Any";
  budget: number;
  owned: OwnedKey[];
  /** Exact catalog ids to place, or undefined to let the planner choose. */
  items?: string[];
}

/** Runs the real planner on a rectangle, exactly as the Room Architect would after loading the spec. */
export function planRectangle(spec: FitSpec): RoomLayout {
  const W = Math.round(spec.widthFt * 12);
  const L = Math.round(spec.lengthFt * 12);
  const o = rectangleOpenings(spec.widthFt);
  return generateRoom({
    vertices: rectangleVertices(W, L),
    openings: [
      { kind: "door", wall: o.door.wall, offsetInches: o.door.offset, widthInches: DOOR_WIDTH, swing: "in" },
      { kind: "window", wall: o.window.wall, offsetInches: o.window.offset, widthInches: WINDOW_WIDTH },
    ],
    style: spec.style,
    budget: spec.budget,
    owned: spec.owned,
    exactIds: spec.items,
  });
}

/**
 * The tightest way through the room, in inches: the smallest clear gap of at
 * least 18 in between two facing pieces, or between a piece and a wall.
 * Rugs, desk-top items and tucked chairs do not block a walkway.
 */
export function tightestWalkway(layout: RoomLayout): number | null {
  const b = layout.bounds;
  const blockers = layout.placed.filter((p) => p.item.mount === "floor" && p.item.category !== "tech_decor");
  const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0) > 1;
  const gaps: number[] = [];
  const add = (g: number) => g >= MIN_PASSAGE && gaps.push(g);
  for (const p of blockers) {
    // A piece backed onto a wall opens onto the opposite wall: that span is a walkway too.
    const left = p.x - b.x;
    const right = b.x + b.w - (p.x + p.w);
    const top = p.y - b.y;
    const bottom = b.y + b.h - (p.y + p.h);
    if (left < 6) add(right);
    if (right < 6) add(left);
    if (top < 6) add(bottom);
    if (bottom < 6) add(top);
    for (const q of blockers) {
      // Neighbours on the same wall sit side by side; they do not face each other.
      if (q === p || (p.wall !== null && p.wall === q.wall)) continue;
      if (overlap(p.y, p.y + p.h, q.y, q.y + q.h)) add(q.x - (p.x + p.w));
      if (overlap(p.x, p.x + p.w, q.x, q.x + q.w)) add(q.y - (p.y + p.h));
    }
  }
  return gaps.length ? Math.floor(Math.min(...gaps)) : null;
}

export interface FitFacts {
  walkway: number | null;
  /** Width in inches of the desk the plan places, or null when the desk is yours. */
  deskWidth: number | null;
  /** Footprint of the stand-in used for an owned bed, as `W×L″`. */
  bedStandIn: string | null;
  total: number;
  fits: boolean;
}

export function fitFacts(layout: RoomLayout): FitFacts {
  const desk = layout.placed.find((p) => p.item.category === "desk");
  const bed = layout.placed.find((p) => p.item.category === "bed_sofa" && p.owned);
  const dims = (p: typeof bed) => (p ? `${Math.round(p.item.widthInches)}×${Math.round(p.item.depthInches)}″` : null);
  return {
    walkway: tightestWalkway(layout),
    deskWidth: desk && !desk.owned ? Math.round(desk.item.widthInches) : null,
    bedStandIn: dims(bed),
    total: layout.total,
    fits: layout.fits,
  };
}

/* ───────────── Clearance & door swing ───────────── */

/** How far an inward door swings, in inches. */
export const DOOR_SWING = 30;
/** A walkway under this is a tight pinch. */
export const PINCH_BELOW = 24;
/** A walkway from this up is comfortable. 24–28″ is snug: neither flagged nor marked. */
export const COMFORT_FROM = 28;
/** Gaps wider than this are open floor, not a walkway worth dimensioning. */
const WALKWAY_MAX = 66;
const MAX_PINCH_SHOWN = 8;
const MAX_COMFORT_SHOWN = 3;

export type ClearanceClass = "pinch" | "snug" | "comfortable";

export interface ClearanceZone {
  id: string;
  /** What bounds the gap: two pieces, a piece and a wall, or a piece and the door's swing. */
  kind: "pieces" | "wall" | "door";
  /** Whole inches, rounded down so 23.9″ never reads as 24″. */
  inches: number;
  cls: ClearanceClass;
  /** The measured line, edge to edge. */
  a: Pt;
  b: Pt;
  /** The floor the gap covers. */
  poly: Pt[];
  /** Ids of the pieces on either side (one for a wall or the door). */
  between: string[];
}

export interface DoorSwing {
  hinge: Pt;
  radius: number;
  /** Points along the swing arc, from the open position to the closed one. */
  arc: Pt[];
  /** The swept floor: hinge, then the arc. */
  sector: Pt[];
  /** A point inside the sector for its label. */
  mid: Pt;
  /** Pieces that sit inside the swing. */
  blockedBy: string[];
}

export interface ClearanceMap {
  door: DoorSwing | null;
  /** Pinch zones (tightest first), then comfortable walkways (widest span first). */
  zones: ClearanceZone[];
  /** Every pinch on the plan, including any beyond the ones drawn. */
  pinchCount: number;
  tightest: number | null;
  /** The zone behind `tightest`: the two objects (or object and wall or door swing) that make the narrowest gap. */
  tightestZone: ClearanceZone | null;
  /** True when anything pinches or the door swing is blocked: the overlay opens by itself. */
  crowded: boolean;
}

const floorBlockers = (layout: RoomLayout) =>
  layout.placed.filter((p) => p.item.mount === "floor" && p.item.category !== "tech_decor");

const classify = (g: number): ClearanceClass => (g < PINCH_BELOW ? "pinch" : g >= COMFORT_FROM ? "comfortable" : "snug");

const rectPoly = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

/** Distance from `from` along a unit direction to the first outline edge, or null. */
function rayToOutline(from: Pt, dir: Pt, outline: readonly Pt[]): number | null {
  let best: number | null = null;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!;
    const b = outline[(i + 1) % outline.length]!;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const den = dir.x * ey - dir.y * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((a.x - from.x) * ey - (a.y - from.y) * ex) / den;
    const u = ((a.x - from.x) * dir.y - (a.y - from.y) * dir.x) / den;
    if (t >= 0 && u >= 0 && u <= 1 && (best === null || t < best)) best = t;
  }
  return best;
}

const strips = (p: PlacedItem) =>
  [
    { side: "left", dir: { x: -1, y: 0 }, from: { x: p.x, y: p.y + p.h / 2 } },
    { side: "right", dir: { x: 1, y: 0 }, from: { x: p.x + p.w, y: p.y + p.h / 2 } },
    { side: "top", dir: { x: 0, y: -1 }, from: { x: p.x + p.w / 2, y: p.y } },
    { side: "bottom", dir: { x: 0, y: 1 }, from: { x: p.x + p.w / 2, y: p.y + p.h } },
  ] as const;

/**
 * Edge-to-edge clearances on the plan, in inches: between facing pieces,
 * between a piece and the wall opposite its back, and between a piece and the
 * entry door's swing. Uses each piece's axis-aligned bounds, the same ones
 * `tightestWalkway` reads, so the two never disagree.
 */
export function clearanceMap(layout: RoomLayout, swing = DOOR_SWING): ClearanceMap {
  const blockers = floorBlockers(layout);
  const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);
  const raw: ClearanceZone[] = [];
  const push = (z: Omit<ClearanceZone, "cls" | "inches"> & { gap: number }) => {
    const { gap, ...rest } = z;
    if (gap < MIN_PASSAGE || gap > WALKWAY_MAX) return;
    const inches = Math.floor(gap);
    raw.push({ ...rest, inches, cls: classify(inches) });
  };

  // Piece to piece.
  for (let i = 0; i < blockers.length; i++) {
    for (let j = i + 1; j < blockers.length; j++) {
      const p = blockers[i]!;
      const q = blockers[j]!;
      // Neighbours on the same wall sit side by side; they do not face each other.
      if (p.wall !== null && p.wall === q.wall) continue;
      const oy = overlap(p.y, p.y + p.h, q.y, q.y + q.h);
      if (oy > 1) {
        const [l, r] = p.x <= q.x ? [p, q] : [q, p];
        const gap = r.x - (l.x + l.w);
        if (gap > 0) {
          const y0 = Math.max(p.y, q.y);
          const y1 = Math.min(p.y + p.h, q.y + q.h);
          const ym = (y0 + y1) / 2;
          push({ id: `${p.item.id}|${q.item.id}`, kind: "pieces", gap, a: { x: l.x + l.w, y: ym }, b: { x: r.x, y: ym }, poly: rectPoly(l.x + l.w, y0, r.x, y1), between: [p.item.id, q.item.id] });
        }
      }
      const ox = overlap(p.x, p.x + p.w, q.x, q.x + q.w);
      if (ox > 1) {
        const [t, d] = p.y <= q.y ? [p, q] : [q, p];
        const gap = d.y - (t.y + t.h);
        if (gap > 0) {
          const x0 = Math.max(p.x, q.x);
          const x1 = Math.min(p.x + p.w, q.x + q.w);
          const xm = (x0 + x1) / 2;
          push({ id: `${p.item.id}|${q.item.id}`, kind: "pieces", gap, a: { x: xm, y: t.y + t.h }, b: { x: xm, y: d.y }, poly: rectPoly(x0, t.y + t.h, x1, d.y), between: [p.item.id, q.item.id] });
        }
      }
    }
  }

  // Piece to wall: the span from a piece's open side to the wall it faces.
  for (const p of blockers) {
    for (const s of strips(p)) {
      const d = rayToOutline(s.from, s.dir, layout.outline);
      if (d === null || d < 6) continue; // backed onto the wall
      const horiz = s.dir.x !== 0;
      const x0 = horiz ? Math.min(s.from.x, s.from.x + s.dir.x * d) : p.x;
      const x1 = horiz ? Math.max(s.from.x, s.from.x + s.dir.x * d) : p.x + p.w;
      const y0 = horiz ? p.y : Math.min(s.from.y, s.from.y + s.dir.y * d);
      const y1 = horiz ? p.y + p.h : Math.max(s.from.y, s.from.y + s.dir.y * d);
      // Another piece in the way means that pair is the real walkway.
      const blocked = blockers.some(
        (q) => q !== p && overlap(x0, x1, q.x, q.x + q.w) > 1 && overlap(y0, y1, q.y, q.y + q.h) > 1,
      );
      if (blocked) continue;
      push({
        id: `${p.item.id}|${s.side}`,
        kind: "wall",
        gap: d,
        a: s.from,
        b: { x: s.from.x + s.dir.x * d, y: s.from.y + s.dir.y * d },
        poly: rectPoly(x0, y0, x1, y1),
        between: [p.item.id],
      });
    }
  }

  // The entry door: its swing arc, and how far each piece sits beyond it.
  let door: DoorSwing | null = null;
  const op = layout.openings.find((o) => o.kind === "door");
  const wall = op ? layout.segments.find((s) => s.id === op.wall) : undefined;
  if (op && wall && !wall.curved && op.swing !== "out") {
    const u0 = op.offsetInches;
    const hinge = framePoint(wall, u0, 0);
    const arc: Pt[] = [];
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * (Math.PI / 2);
      arc.push(framePoint(wall, u0 + swing * Math.sin(a), swing * Math.cos(a)));
    }
    const blockedBy: string[] = [];
    for (const p of blockers) {
      const cx = Math.min(p.x + p.w, Math.max(p.x, hinge.x));
      const cy = Math.min(p.y + p.h, Math.max(p.y, hinge.y));
      const dist = Math.hypot(cx - hinge.x, cy - hinge.y);
      if (dist < 1e-6) continue;
      const dir = { x: (cx - hinge.x) / dist, y: (cy - hinge.y) / dist };
      // Only pieces on the swing's side of the hinge count.
      if (dir.x * wall.n.x + dir.y * wall.n.y < -0.01 || dir.x * wall.d.x + dir.y * wall.d.y < -0.01) continue;
      const gap = dist - swing;
      if (gap < 0) blockedBy.push(p.item.id);
      if (gap > WALKWAY_MAX) continue;
      const g = Math.max(0, gap);
      const a = { x: hinge.x + dir.x * swing, y: hinge.y + dir.y * swing };
      const b = { x: cx, y: cy };
      const nx = -dir.y * 5;
      const ny = dir.x * 5;
      const inches = Math.floor(g);
      // A gap under the passage floor is a piece touching the swing: still a pinch worth showing.
      raw.push({
        id: `door|${p.item.id}`,
        kind: "door",
        inches,
        cls: classify(inches),
        a,
        b,
        poly: [
          { x: a.x + nx, y: a.y + ny },
          { x: b.x + nx, y: b.y + ny },
          { x: b.x - nx, y: b.y - ny },
          { x: a.x - nx, y: a.y - ny },
        ],
        between: [p.item.id],
      });
    }
    door = { hinge, radius: swing, arc, sector: [hinge, ...arc], mid: framePoint(wall, u0 + swing * 0.55, swing * 0.5), blockedBy };
  }

  const pinches = raw.filter((z) => z.cls === "pinch").sort((a, b) => a.inches - b.inches);
  // The longer side of the gap is how wide the flow is; widest flows get the dimension lines.
  const span = (z: ClearanceZone) =>
    Math.max(Math.abs(z.poly[2]!.x - z.poly[0]!.x), Math.abs(z.poly[2]!.y - z.poly[0]!.y));
  const comfy = raw.filter((z) => z.cls === "comfortable" && z.kind !== "door").sort((a, b) => span(b) - span(a));
  const doorComfy = raw.filter((z) => z.cls === "comfortable" && z.kind === "door").sort((a, b) => a.inches - b.inches);
  const shownComfy = [...comfy, ...doorComfy].slice(0, MAX_COMFORT_SHOWN);
  const all = [...raw].sort((a, b) => a.inches - b.inches);
  return {
    door,
    zones: [...pinches.slice(0, MAX_PINCH_SHOWN), ...shownComfy],
    pinchCount: pinches.length,
    tightest: all.length ? all[0]!.inches : null,
    tightestZone: all[0] ?? null,
    crowded: pinches.length > 0 || (door?.blockedBy.length ?? 0) > 0,
  };
}

export interface LabelBox {
  key: string;
  at: Pt;
  w: number;
  h: number;
}

/**
 * Settles each label on the first spot, nearest its anchor, that touches no
 * obstacle, no earlier label and stays inside `bounds`. A label that had to move
 * reports `moved` so the caller can draw a leader back to its anchor.
 */
export function placeLabels(
  labels: readonly LabelBox[],
  obstacles: readonly Rect[],
  bounds: Rect,
): Map<string, { x: number; y: number; moved: boolean }> {
  const out = new Map<string, { x: number; y: number; moved: boolean }>();
  const taken: Rect[] = [...obstacles];
  const hits = (r: Rect) =>
    taken.some((o) => r.x < o.x + o.w && r.x + r.w > o.x && r.y < o.y + o.h && r.y + r.h > o.y);
  for (const l of labels) {
    let chosen: { x: number; y: number; moved: boolean } | null = null;
    outer: for (let ring = 0; ring <= 6; ring++) {
      const stepX = l.w * 0.5 + 3;
      const stepY = l.h + 2;
      const offsets: [number, number][] =
        ring === 0
          ? [[0, 0]]
          : [
              [0, -ring * stepY],
              [0, ring * stepY],
              [-ring * stepX, 0],
              [ring * stepX, 0],
              [-ring * stepX, -ring * stepY],
              [ring * stepX, -ring * stepY],
              [-ring * stepX, ring * stepY],
              [ring * stepX, ring * stepY],
            ];
      for (const [dx, dy] of offsets) {
        const x = Math.min(bounds.x + bounds.w - l.w / 2, Math.max(bounds.x + l.w / 2, l.at.x + dx));
        const y = Math.min(bounds.y + bounds.h - l.h / 2, Math.max(bounds.y + l.h / 2, l.at.y + dy));
        const r = { x: x - l.w / 2, y: y - l.h / 2, w: l.w, h: l.h };
        if (!hits(r)) {
          chosen = { x, y, moved: ring > 0 };
          taken.push(r);
          break outer;
        }
      }
    }
    if (!chosen) {
      // No clean spot: keep it at its anchor, and let it claim the space anyway.
      chosen = { x: l.at.x, y: l.at.y, moved: false };
      taken.push({ x: l.at.x - l.w / 2, y: l.at.y - l.h / 2, w: l.w, h: l.h });
    }
    out.set(l.key, chosen);
  }
  return out;
}

/* ───────────── Zones ───────────── */

export const TIER_LABEL: Record<SizeTier, string> = {
  compact: "Compact room",
  medium: "Medium room",
  large: "Large open studio",
};

const list = (items: readonly string[]) =>
  items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/** One line naming the room's size and its zones: `Large open studio · 438 sq ft · Work zone, Sleep zone and Lounge island`. */
export function zoneReadout(layout: RoomLayout): string {
  const zones = layout.zones.map((z) => z.label);
  return `${TIER_LABEL[layout.tier]} · ${Math.round(layout.areaSqFt)} sq ft${zones.length ? ` · ${list(zones)}` : ""}`;
}

const trimSentence = (t: ZoneTrim, cap: string): string => {
  if (t.reason === "budget") {
    return t.kept.length
      ? `${t.zone} trimmed to stay under your ${cap} cap: kept the ${list(t.kept)}, left out the ${list(t.left)}. Bed, desk and chair come first.`
      : `${t.zone} skipped to stay under your ${cap} cap: nothing for a second zone fits what is left. Bed, desk and chair come first.`;
  }
  return t.zone === "Lounge island"
    ? `${t.zone} trimmed: the ${list(t.left)} would not leave 30″ of clear floor all round.`
    : `${t.zone} trimmed: no wall has room for the ${list(t.left)}.`;
};

/** Plain sentences for any second-zone pieces left out, whether for the budget or for floor space. */
export function zoneNotes(layout: RoomLayout, money: (n: number) => string): string[] {
  return layout.zoneTrims.map((t) => trimSentence(t, money(layout.budget)));
}

/* ───────────── What changed ───────────── */

export interface FitSnapshot {
  total: number;
  /** Tightest walkway in inches, or null when the plan has none. */
  walkway: number | null;
}

export interface LayoutDelta {
  /** Next total minus previous total: negative means money freed. */
  dollars: number;
  /** Next walkway minus previous, or null when either plan has no walkway. */
  walkway: number | null;
}

export function layoutDelta(prev: FitSnapshot, next: FitSnapshot): LayoutDelta {
  return {
    dollars: next.total - prev.total,
    walkway: prev.walkway === null || next.walkway === null ? null : next.walkway - prev.walkway,
  };
}

export interface DeltaBadge {
  /** `good` frees money or opens floor; `cost` spends money or tightens the way through. */
  tone: "good" | "cost";
  text: string;
}

/** The badges a delta reads as: `+$240 freed`, `+9″ walkway gained`. A zero change makes no badge. */
export function deltaBadges(d: LayoutDelta, fmt: (n: number) => string): DeltaBadge[] {
  const out: DeltaBadge[] = [];
  if (d.dollars < 0) out.push({ tone: "good", text: `+${fmt(-d.dollars)} freed` });
  else if (d.dollars > 0) out.push({ tone: "cost", text: `+${fmt(d.dollars)} added` });
  if (d.walkway !== null && d.walkway > 0) out.push({ tone: "good", text: `+${d.walkway}″ walkway gained` });
  else if (d.walkway !== null && d.walkway < 0) out.push({ tone: "cost", text: `−${-d.walkway}″ walkway lost` });
  return out;
}

/* ───────────── Walkability readout ───────────── */

export interface Walkability {
  tone: "pinch" | "snug" | "clear" | "none";
  /** The pill: `Tight pinch (10″)` or `Clear walkways · 28″ min`. */
  label: string;
  /** Plain English naming what makes the tightest gap. */
  note: string;
}

const NOUN: Record<string, string> = {
  desk: "desk",
  seating: "chair",
  bed_sofa: "bed",
  lighting: "lamp",
  rug: "rug",
  storage: "storage unit",
  tech_decor: "decor",
};

/** Names the tightest gap in words: which two pieces, or which piece and the wall or the door swing. */
export function walkability(map: ClearanceMap, layout: RoomLayout): Walkability {
  const z = map.tightestZone;
  if (!z) return { tone: "none", label: "No walkway to measure", note: "No two pieces, or piece and wall, face each other closely enough to need a gap." };
  const pieces = z.between.map((id) => layout.placed.find((p) => p.item.id === id)).filter((p): p is PlacedItem => !!p);
  const nouns = pieces.map((p) => NOUN[p.item.category] ?? "piece");
  const names = pieces.map((p, i) => {
    const same = nouns.filter((n) => n === nouns[i]).length > 1;
    return `${p.owned ? "your " : "the "}${nouns[i]}${same ? ` (${p.item.name})` : ""}`;
  });
  const a = names[0] ?? "a piece";
  const other = z.kind === "wall" ? "the wall" : z.kind === "door" ? "the door swing" : (names[1] ?? "another piece");
  const short = (n: string) => n.replace(/^(your|the) /, "").replace(/ \(.*\)$/, "");
  const shortOther = z.kind === "pieces" ? short(other) : z.kind === "wall" ? "wall" : "door swing";
  const pair = `${short(a)} & ${shortOther}`;
  const where = `${a[0]!.toUpperCase()}${a.slice(1)} and ${other}`;
  if (z.cls === "pinch")
    return { tone: "pinch", label: `Tight pinch (${z.inches}″) between ${pair}`, note: `${where} leave only ${z.inches}″ to walk through. Under ${PINCH_BELOW}″ is a pinch.` };
  if (z.cls === "snug")
    return { tone: "snug", label: `Snug walkway (${z.inches}″) between ${pair}`, note: `${where} leave ${z.inches}″: passable, but ${COMFORT_FROM}″ or more feels open.` };
  return { tone: "clear", label: `Clear walkways · ${z.inches}″ min`, note: `The narrowest gap is ${z.inches}″, between ${a} and ${other}.` };
}
