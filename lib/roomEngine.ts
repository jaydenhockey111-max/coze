/**
 * TALO room engine: a deterministic layout and budget engine.
 *
 * Given a floorplan (a closed loop of wall vertices in inches, any wall of
 * which may bow into a curve), its doors and windows, a style and a budget,
 * it picks catalog items that fit the money and the vibe, then places each
 * one on a collision-free footprint inside the walls.
 *
 * Coordinate system (plan view, inches):
 *   x runs right, y runs down. Vertices are listed clockwise on screen, so the
 *   floor is always on the right-hand side of each wall as you walk it.
 *   Wall `i` runs from vertex `i` to vertex `i + 1` and is named by the id of
 *   its start vertex. `curveBulge` on a vertex bends its wall into a quadratic
 *   Bézier: the bulge is how far, in inches, the wall's midpoint sits from the
 *   straight chord. Positive bows outward (more floor), negative bows inward.
 *
 * Footprints are oriented boxes: { cx, cy, w, h, a } where `w` runs along the
 *   wall the piece backs onto, `h` runs into the room, and `a` is the angle of
 *   the wall in radians. Placement checks every box with point-in-polygon and
 *   wall-crossing tests against the flattened outline (curves included), and
 *   separating-axis tests between pieces.
 *
 * Opening offsets are measured along their wall from its start vertex, in the
 *   wall's own direction. Doors and windows sit on straight walls only.
 *
 * The same spec and seed always produce the same layout. `shuffleRoom()`
 * advances the seed for a new variation.
 */

import {
  CATALOG,
  CATALOG_INDEX,
  type CatalogCategory,
  type CatalogItem,
  type Style,
} from "@/data/catalog";

/* ───────────────────────────── Types ───────────────────────────── */

export interface Pt {
  x: number;
  y: number;
}

/** One corner of the floorplan. `curveBulge` bends the wall that starts here. */
export interface Vertex {
  id: string;
  x: number;
  y: number;
  curveBulge?: number;
}

/** A wall, derived from two consecutive vertices. */
export interface Segment {
  /** The id of the start vertex. */
  id: string;
  index: number;
  a: Pt;
  b: Pt;
  /** Signed bulge in inches; 0 for a straight wall. */
  bulge: number;
  curved: boolean;
  /** Straight-line distance from a to b. */
  chord: number;
  /** Length along the wall: the chord, or the arc for a curve. */
  length: number;
  /** Unit direction a → b. */
  d: Pt;
  /** Unit normal pointing into the room. */
  n: Pt;
  /** +1 for clockwise floorplans, −1 if the loop runs the other way. */
  orient: 1 | -1;
  /** Bézier control point (curves only, equal to the midpoint otherwise). */
  control: Pt;
  /** The point on the wall halfway along it. */
  mid: Pt;
  /** The wall flattened to a polyline, a → b inclusive. */
  points: Pt[];
  /** Radius of the circle through a, mid and b. Null for straight walls. */
  radius: number | null;
}

export interface Opening {
  kind: "door" | "window";
  /** Id of the wall (its start vertex). */
  wall: string;
  /** Distance from the wall's start vertex to the near edge of the opening. */
  offsetInches: number;
  widthInches: number;
  /** Doors only. Defaults to "in", which reserves a swing square inside the room. */
  swing?: "in" | "out";
}

export interface RoomSpec {
  /** The floorplan loop, inches. At least three vertices. */
  vertices: Vertex[];
  openings: Opening[];
  /** A catalog style, or "Any" to mix every style. */
  style: Style | "Any";
  /**
   * Budget cap in whole USD. The layout stays under it whenever a layout with
   * a bed, desk and chair can. When even the leanest set cannot, the engine
   * keeps the essentials anyway and reports the gap in `overBy`, instead of
   * quietly dropping a bed to hit the number.
   */
  budget: number;
  /** Essentials the person already has. They take real floor space at $0. */
  owned?: OwnedKey[];
  /** Variation seed. 0 (default) is the editor's pick. */
  seed?: number;
  /** Item ids to keep when shuffling. Each is used for its own category first. */
  lockedIds?: string[];
  /**
   * Places exactly these items, in slot order, and nothing else: no budget or
   * style filter. Used by share links and the budget optimizer so the same list
   * always lands on the same plan.
   */
  exactIds?: string[];
}

/** An oriented box: centre, size along its own axes, angle in radians. */
export interface OBox {
  cx: number;
  cy: number;
  /** Extent along the wall (local x). */
  w: number;
  /** Extent into the room (local y). */
  h: number;
  a: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlacedItem {
  item: CatalogItem;
  /** The footprint. */
  box: OBox;
  /** Degrees clockwise. 0 = back to a wall running left to right, facing down the plan. */
  angle: number;
  /** Axis-aligned bounds of the footprint, for labels and quick checks. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** The wall id the item backs onto. Null for rugs. */
  wall: string | null;
  /** For surface items, the id of the desk or storage piece it sits on. */
  onTopOf?: string;
  /** Footprint plus the working clearance in front of it (chair space, drawer pull). */
  clearance: OBox;
  /** A piece the person already owns: it takes floor space but costs $0 and is not for sale. */
  owned?: boolean;
  /** Set on the pieces of the lounge zone the planner adds to larger rooms. */
  zone?: "lounge";
}

/** Pieces a person may already own. Each takes real floor space and adds no cost. */
export type OwnedKey = "bed" | "desk" | "chair";

export const OWNED_KEYS: readonly OwnedKey[] = ["bed", "desk", "chair"];

export const OWNED_CATEGORY: Record<OwnedKey, CatalogCategory> = {
  bed: "bed_sofa",
  desk: "desk",
  chair: "seating",
};

export const OWNED_LABEL: Record<OwnedKey, string> = { bed: "Bed", desk: "Desk", chair: "Chair" };

/** Typical footprints stood in for the pieces a person owns, largest first choice first. */
const OWNED_STAND_INS: Record<OwnedKey, string[]> = {
  bed: ["bed_sofa-floyd-bed-queen", "bed_sofa-ikea-hemnes-daybed", "bed_sofa-ikea-utaker"],
  desk: ["desk-ikea-trotten", "desk-ikea-lisabo"],
  chair: ["seating-ikea-markus", "seating-ikea-teodores"],
};

export interface EssentialStatus {
  key: OwnedKey;
  label: string;
  /** `kept` is a piece to buy, `owned` is one already in the room, `missing` could not be placed. */
  state: "kept" | "owned" | "missing";
  reason?: SkippedSlot["reason"];
}

export interface SkippedSlot {
  category: CatalogCategory;
  reason: "budget" | "style" | "space" | "no_surface";
}

export interface RoomLayout {
  seed: number;
  style: Style | "Any";
  budget: number;
  vertices: Vertex[];
  segments: Segment[];
  /** The floor outline, curves flattened. */
  outline: Pt[];
  /** Floor area in square inches. */
  areaInches: number;
  bounds: Rect;
  /** Overall width and length of the floorplan's bounding box. */
  widthInches: number;
  lengthInches: number;
  openings: Opening[];
  placed: PlacedItem[];
  /** Cost of the pieces to buy. Pieces already owned add nothing. */
  total: number;
  /** Budget minus total. Negative when the essentials alone exceed the cap. */
  remaining: number;
  /** Dollars the layout sits above the cap, 0 when it is within it. */
  overBy: number;
  /** Bed, desk and chair: bought, owned or missing. */
  essentials: EssentialStatus[];
  /** True when every essential is in the room and the total is within the cap. */
  fits: boolean;
  skipped: SkippedSlot[];
  /** Areas kept clear: door swings and landings. Useful for drawing. */
  keepOut: OBox[];
  /** Inputs that were clamped or dropped, in plain words. */
  warnings: string[];
  /** Floor area in square feet. */
  areaSqFt: number;
  /** How much room there is to furnish: compact, medium or large. */
  tier: SizeTier;
  /** The working, sleeping and lounge zones the plan ended up with. */
  zones: ZoneSummary[];
  /** Pieces of a second zone left out, and why. Empty when nothing was trimmed. */
  zoneTrims: ZoneTrim[];
}

/** Under 140 sq ft the room stays one tight perimeter; 140–260 adds a lounge corner; over 260 it opens up. */
export const COMPACT_BELOW_SQFT = 140;
export const LARGE_ABOVE_SQFT = 260;
/** From this area a lounge can float in the middle of the room as an island. */
export const ISLAND_FROM_SQFT = 220;
/** Clear floor kept on every side of a floating island, inches. */
export const ISLAND_WALKWAY = 30;

export type SizeTier = "compact" | "medium" | "large";

export const sizeTier = (sqFt: number): SizeTier =>
  sqFt < COMPACT_BELOW_SQFT ? "compact" : sqFt <= LARGE_ABOVE_SQFT ? "medium" : "large";

export interface ZoneSummary {
  id: "work" | "sleep" | "lounge";
  label: string;
  itemIds: string[];
}

export interface ZoneTrim {
  zone: "Lounge island" | "Lounge corner";
  /** Plain names of the pieces left out, such as `floor lamp`. */
  left: string[];
  /** Plain names of the pieces kept. */
  kept: string[];
  reason: "budget" | "space";
}

/* ───────────────────────────── Units ───────────────────────────── */

export const MIN_ROOM_FT = 6;
export const MAX_ROOM_FT = 40;
const MAX_IN = MAX_ROOM_FT * 12;

export const DOOR_WIDTH = 32;
export const WINDOW_WIDTH = 48;
/** The shortest wall the engine and the drafting tools accept, inches. */
export const MIN_WALL = 12;

export const ftToIn = (ft: number) => Math.round(ft * 12);

/** 126 → `10′ 6″`. Used for drafting callouts. */
export function formatFeetInches(inches: number): string {
  const total = Math.max(0, Math.round(inches));
  const ft = Math.floor(total / 12);
  const inch = total % 12;
  return `${ft}′ ${inch}″`;
}

/* ───────────────────────────── Floorplan geometry ───────────────────────────── */

/** Line pieces per curved wall when flattening. */
const CURVE_STEPS = 16;

export function bezierPoint(a: Pt, c: Pt, b: Pt, t: number): Pt {
  const u = 1 - t;
  return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y };
}

/** Shoelace area; positive when the loop runs clockwise on screen (y down). */
export function signedArea(pts: readonly Pt[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    s += p.x * q.y - q.x * p.y;
  }
  return s / 2;
}

/** Every wall of a floorplan, with its frame, flattened curve and measurements. */
export function segmentsOf(vertices: readonly Vertex[]): Segment[] {
  const n = vertices.length;
  const orient: 1 | -1 = signedArea(vertices) < 0 ? -1 : 1;
  return vertices.map((v, index) => {
    const w = vertices[(index + 1) % n]!;
    const a = { x: v.x, y: v.y };
    const b = { x: w.x, y: w.y };
    const chord = Math.hypot(b.x - a.x, b.y - a.y);
    const d = chord > 0 ? { x: (b.x - a.x) / chord, y: (b.y - a.y) / chord } : { x: 1, y: 0 };
    const nrm = { x: -d.y * orient, y: d.x * orient };
    const bulge = v.curveBulge ?? 0;
    const curved = Math.abs(bulge) >= 1;
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    // The curve's midpoint sits half way to the control point, so the control is twice the bulge out.
    const control = curved ? { x: m.x - nrm.x * 2 * bulge, y: m.y - nrm.y * 2 * bulge } : m;
    const mid = curved ? { x: m.x - nrm.x * bulge, y: m.y - nrm.y * bulge } : m;
    let points: Pt[] = [a, b];
    let length = chord;
    if (curved) {
      points = Array.from({ length: CURVE_STEPS + 1 }, (_, k) => bezierPoint(a, control, b, k / CURVE_STEPS));
      length = 0;
      for (let k = 1; k < points.length; k++) {
        length += Math.hypot(points[k]!.x - points[k - 1]!.x, points[k]!.y - points[k - 1]!.y);
      }
    }
    const radius = curved ? (chord * chord) / 4 / (2 * Math.abs(bulge)) + Math.abs(bulge) / 2 : null;
    return { id: v.id, index, a, b, bulge: curved ? bulge : 0, curved, chord, length, d, n: nrm, orient, control, mid, points, radius };
  });
}

/** The floor outline as one closed polyline (curves flattened, no repeated closing point). */
export const outlineOf = (segments: readonly Segment[]): Pt[] => segments.flatMap((s) => s.points.slice(0, -1));

/** A point on a straight wall: `u` along it from its start, `v` into the room. */
export const framePoint = (s: Segment, u: number, v: number): Pt => ({
  x: s.a.x + s.d.x * u + s.n.x * v,
  y: s.a.y + s.d.y * u + s.n.y * v,
});

/** A box in a straight wall's frame, as an oriented box in plan inches. */
export function frameBox(s: Segment, u: number, v: number, along: number, deep: number): OBox {
  const c = framePoint(s, u + along / 2, v + deep / 2);
  return { cx: c.x, cy: c.y, w: along, h: deep, a: Math.atan2(s.orient * s.d.y, s.orient * s.d.x) };
}

export function pointInPolygon(p: Pt, poly: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** True when two segments cross at a single interior point. Touching ends do not count. */
export function segmentsCross(p1: Pt, p2: Pt, q1: Pt, q2: Pt): boolean {
  const d1 = cross(q1, q2, p1);
  const d2 = cross(q1, q2, p2);
  const d3 = cross(p1, p2, q1);
  const d4 = cross(p1, p2, q2);
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
}

/** Shortest distance from p to the segment ab. */
export function pointSegmentDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/** Corners of an oriented box, optionally pulled in by `inset` on every side. */
export function corners(b: OBox, inset = 0): Pt[] {
  const c = Math.cos(b.a);
  const s = Math.sin(b.a);
  const hw = Math.max(0, b.w / 2 - inset);
  const hh = Math.max(0, b.h / 2 - inset);
  return [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([u, v]) => ({ x: b.cx + u! * c - v! * s, y: b.cy + u! * s + v! * c }));
}

/** Separating-axis test. Boxes that only touch do not overlap. */
export function boxesOverlap(A: OBox, B: OBox): boolean {
  const ca = corners(A);
  const cb = corners(B);
  const axes = [A.a, A.a + Math.PI / 2, B.a, B.a + Math.PI / 2];
  for (const t of axes) {
    const ax = Math.cos(t);
    const ay = Math.sin(t);
    let minA = Infinity;
    let maxA = -Infinity;
    let minB = Infinity;
    let maxB = -Infinity;
    for (const p of ca) {
      const v = p.x * ax + p.y * ay;
      minA = Math.min(minA, v);
      maxA = Math.max(maxA, v);
    }
    for (const p of cb) {
      const v = p.x * ax + p.y * ay;
      minB = Math.min(minB, v);
      maxB = Math.max(maxB, v);
    }
    if (maxA <= minB + 0.01 || maxB <= minA + 0.01) return false;
  }
  return true;
}

function aabb(pts: readonly Pt[]): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** A prepared floor outline for fast containment tests. */
interface Floor {
  outline: Pt[];
  bounds: Rect;
}

/**
 * True when a box lies on the floor: every corner inside the outline, no wall
 * (straight or curved) crossing any of its edges and no wall corner poking into
 * it. Sitting flush against a wall is fine: the box is pulled in by a hair first.
 */
function onFloor(box: OBox, floor: Floor): boolean {
  const q = corners(box, 0.25);
  const bb = aabb(q);
  const fb = floor.bounds;
  if (bb.x < fb.x || bb.y < fb.y || bb.x + bb.w > fb.x + fb.w || bb.y + bb.h > fb.y + fb.h) return false;
  if (!q.every((p) => pointInPolygon(p, floor.outline))) return false;
  const o = floor.outline;
  for (let i = 0; i < o.length; i++) {
    const a = o[i]!;
    const b = o[(i + 1) % o.length]!;
    if (Math.max(a.x, b.x) < bb.x || Math.min(a.x, b.x) > bb.x + bb.w) continue;
    if (Math.max(a.y, b.y) < bb.y || Math.min(a.y, b.y) > bb.y + bb.h) continue;
    for (let k = 0; k < 4; k++) if (segmentsCross(a, b, q[k]!, q[(k + 1) % 4]!)) return false;
    if (pointInPolygon(a, q)) return false;
  }
  return true;
}

/**
 * Whether a floorplan can be drawn and furnished: at least three corners, no
 * wall shorter than `MIN_WALL`, no curve deeper than half its chord, walls
 * that never cross or touch each other, and a clockwise loop.
 */
export function isValidShape(vertices: readonly Vertex[]): boolean {
  if (vertices.length < 3 || vertices.length > 32) return false;
  if (!vertices.every((v) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.curveBulge ?? 0))) return false;
  const segs = segmentsOf(vertices);
  if (segs.some((s) => s.chord < MIN_WALL || Math.abs(s.bulge) > s.chord / 2 + 0.5)) return false;
  const edges: { a: Pt; b: Pt; seg: number }[] = [];
  segs.forEach((s) => {
    for (let k = 1; k < s.points.length; k++) edges.push({ a: s.points[k - 1]!, b: s.points[k]!, seg: s.index });
  });
  const n = segs.length;
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 2; j < edges.length; j++) {
      if (i === 0 && j === edges.length - 1) continue; // the loop closes here
      const e = edges[i]!;
      const f = edges[j]!;
      if (segmentsCross(e.a, e.b, f.a, f.b)) return false;
    }
  }
  // A corner must keep its distance from every wall it does not belong to.
  for (let vi = 0; vi < n; vi++) {
    const p = segs[vi]!.a;
    const prev = (vi - 1 + n) % n;
    for (const e of edges) {
      if (e.seg === vi || e.seg === prev) continue;
      if (pointSegmentDistance(p, e.a, e.b) < 6) return false;
    }
  }
  return signedArea(outlineOf(segs)) > 0;
}

/* ───────────────────────────── Presets ───────────────────────────── */

export interface RoomPreset {
  key: "rectangle" | "l-shape" | "bay" | "curved";
  label: string;
  vertices: Vertex[];
  door: { wall: string; offset: number };
  window: { wall: string; offset: number };
}

/** A W × L rectangle with its top-left corner at the origin, ids nw, ne, se, sw. */
export const rectangleVertices = (W: number, L: number): Vertex[] => [
  { id: "nw", x: 0, y: 0 },
  { id: "ne", x: W, y: 0 },
  { id: "se", x: W, y: L },
  { id: "sw", x: 0, y: L },
];

export const ROOM_PRESETS: readonly RoomPreset[] = [
  {
    key: "rectangle",
    label: "Rectangle",
    vertices: rectangleVertices(144, 174),
    door: { wall: "se", offset: 94 },
    window: { wall: "nw", offset: 50 },
  },
  {
    key: "l-shape",
    label: "L-Shape",
    vertices: [
      { id: "a", x: 0, y: 0 },
      { id: "b", x: 216, y: 0 },
      { id: "c", x: 216, y: 108 },
      { id: "d", x: 120, y: 108 },
      { id: "e", x: 120, y: 216 },
      { id: "f", x: 0, y: 216 },
    ],
    door: { wall: "e", offset: 30 },
    window: { wall: "a", offset: 84 },
  },
  {
    key: "bay",
    label: "Bay / Angled",
    vertices: [
      { id: "a", x: 0, y: 36 },
      { id: "b", x: 48, y: 36 },
      { id: "c", x: 66, y: 0 },
      { id: "d", x: 126, y: 0 },
      { id: "e", x: 144, y: 36 },
      { id: "f", x: 192, y: 36 },
      { id: "g", x: 192, y: 216 },
      { id: "h", x: 36, y: 216 },
      { id: "i", x: 0, y: 180 },
    ],
    door: { wall: "g", offset: 24 },
    window: { wall: "c", offset: 6 },
  },
  {
    key: "curved",
    label: "Curved Studio",
    vertices: [
      { id: "a", x: 0, y: 0 },
      { id: "b", x: 180, y: 0, curveBulge: 42 },
      { id: "c", x: 180, y: 192 },
      { id: "d", x: 0, y: 192 },
    ],
    door: { wall: "c", offset: 30 },
    window: { wall: "a", offset: 66 },
  },
];

/* ───────────────────────────── Seeded RNG ───────────────────────────── */

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The seed after `seed`. Never returns 0, so a shuffle never lands back on the editor's pick. */
export const nextSeed = (seed: number) => ((Math.imul(seed >>> 0, 1103515245) + 12345) >>> 0) || 1;

/* ───────────────────────────── Rules ───────────────────────────── */

/** Working clearance in front of an item, inches. */
const FRONT_CLEARANCE: Record<CatalogCategory, number> = {
  desk: 30,
  seating: 18,
  bed_sofa: 24,
  lighting: 0,
  rug: 0,
  storage: 24,
  tech_decor: 0,
};

/** Depth of the zone in front of a window where tall pieces are not allowed. */
const WINDOW_ZONE = 24;
/** Minimum landing inside an out-swinging door. */
const DOOR_LANDING = 30;
/** How far a task chair slides under the desk. */
const TUCK = 6;

/**
 * The shopping list, in placement order. Weights split the budget; the first
 * two slots are required, so money is held back for them.
 */
const SLOTS: { category: CatalogCategory; weight: number; required?: boolean }[] = [
  { category: "desk", weight: 0.22, required: true },
  { category: "seating", weight: 0.18, required: true },
  { category: "bed_sofa", weight: 0.25, required: true },
  { category: "storage", weight: 0.1 },
  { category: "rug", weight: 0.08 },
  { category: "lighting", weight: 0.06 },
  { category: "tech_decor", weight: 0.05 },
  { category: "tech_decor", weight: 0.03 },
  { category: "lighting", weight: 0.03 },
];

const isScreen = (i: CatalogItem) => /monitor|display/i.test(i.name);
const prefersStorageTop = (i: CatalogItem) => /turntable|speaker|radio/i.test(i.name);

/* ───────────────────────────── Spec cleanup ───────────────────────────── */

function normalise(spec: RoomSpec) {
  const warnings: string[] = [];

  let vertices: Vertex[] = spec.vertices
    .filter((v) => Number.isFinite(v.x) && Number.isFinite(v.y))
    .map((v) => {
      const x = Math.min(MAX_IN, Math.max(0, Math.round(v.x)));
      const y = Math.min(MAX_IN, Math.max(0, Math.round(v.y)));
      const out: Vertex = { id: v.id, x, y };
      if (v.curveBulge && Number.isFinite(v.curveBulge) && Math.round(v.curveBulge) !== 0) out.curveBulge = Math.round(v.curveBulge);
      return out;
    });
  // Tame curves deeper than a half circle.
  const raw = segmentsOf(vertices);
  vertices = vertices.map((v, i) => {
    const s = raw[i];
    if (!s || !v.curveBulge) return v;
    const cap = Math.floor(s.chord / 2);
    if (Math.abs(v.curveBulge) <= cap) return v;
    warnings.push("A curved wall was eased to a half circle.");
    return { ...v, curveBulge: Math.sign(v.curveBulge) * cap };
  });
  if (vertices.length < 3 || Math.abs(signedArea(vertices)) < MIN_ROOM_FT * MIN_ROOM_FT * 144 * 0.5) {
    warnings.push("The floorplan was too small to draw, so a 12 ft square stands in.");
    vertices = rectangleVertices(144, 144);
  }

  const segments = segmentsOf(vertices);
  const byId = new Map(segments.map((s) => [s.id, s]));
  const openings: Opening[] = [];
  for (const o of spec.openings) {
    const s = byId.get(o.wall);
    if (!s || s.curved) {
      warnings.push(`A ${o.kind} was left off: it needs a straight wall.`);
      continue;
    }
    const len = Math.floor(s.length);
    const width = Math.min(Math.max(12, Math.round(o.widthInches)), len);
    const offset = Math.min(Math.max(0, Math.round(o.offsetInches)), len - width);
    if (width !== o.widthInches || offset !== o.offsetInches) warnings.push(`A ${o.kind} was moved to fit its wall.`);
    openings.push({ ...o, widthInches: width, offsetInches: offset });
  }

  const outline = outlineOf(segments);
  const floor: Floor = { outline, bounds: aabb(outline) };
  const budget = Math.max(0, Math.floor(Number.isFinite(spec.budget) ? spec.budget : 0));
  return { vertices, segments, floor, openings, budget, warnings };
}

function keepOutZones(openings: Opening[], byId: Map<string, Segment>) {
  const doors: OBox[] = [];
  const windows: OBox[] = [];
  for (const o of openings) {
    const s = byId.get(o.wall);
    if (!s) continue;
    if (o.kind === "door") {
      const depth = o.swing === "out" ? DOOR_LANDING : Math.max(o.widthInches, DOOR_LANDING);
      doors.push(frameBox(s, o.offsetInches, 0, o.widthInches, depth));
    } else {
      windows.push(frameBox(s, o.offsetInches, 0, o.widthInches, WINDOW_ZONE));
    }
  }
  return { doors, windows };
}

/* ───────────────────────────── Placement ───────────────────────────── */

interface Ctx {
  floor: Floor;
  segments: Segment[];
  byId: Map<string, Segment>;
  openings: Opening[];
  doors: OBox[];
  windows: OBox[];
  placed: PlacedItem[];
  rng: () => number;
  jitter: number;
  /** Surface space used on each host, as [start, end] intervals along the host. */
  shelves: Map<string, [number, number][]>;
  /** Wall-local position of each placed floor item, for surface packing. */
  local: Map<string, { wall: string; u: number; along: number; deep: number }>;
  /** Set only while an essential (bed, desk, chair) retries after every piece-by-door-swing-safe spot failed. */
  relaxDoorPassage?: boolean;
}

const centreDist = (a: OBox, b: OBox) => Math.hypot(a.cx - b.cx, a.cy - b.cy);

function finish(item: CatalogItem, box: OBox, clearance: OBox, wall: string | null, onTopOf?: string): PlacedItem {
  const bb = aabb(corners(box));
  let angle = Math.round(((box.a * 180) / Math.PI) * 100) / 100;
  if (angle < 0) angle += 360;
  const p: PlacedItem = { item, box, angle, x: bb.x, y: bb.y, w: bb.w, h: bb.h, wall, clearance };
  if (onTopOf) p.onTopOf = onTopOf;
  return p;
}

function bodies(ctx: Ctx) {
  return ctx.placed.filter((p) => p.item.mount !== "underlay" && p.item.mount !== "surface");
}

/** How far an inward door swings, in inches. Matches the swing arc the clearance overlay draws. */
const DOOR_ARC = 30;
/** No piece may leave less than this between itself and a door's swing: a gap that narrow is a trap, not a way through. */
export const MIN_PASSAGE = 18;

/**
 * Gap in inches between a floor piece and the swing arc of an inward door, measured the way
 * the clearance overlay does (hinge to the nearest point of the piece's bounds, less the swing).
 * Null when the piece sits behind the hinge, where the door never opens toward it.
 */
function doorSwingGap(ctx: Ctx, body: OBox): number | null {
  let tightest: number | null = null;
  const bb = aabb(corners(body));
  for (const o of ctx.openings) {
    if (o.kind !== "door" || o.swing === "out") continue;
    const wall = ctx.byId.get(o.wall);
    if (!wall || wall.curved) continue;
    const hinge = framePoint(wall, o.offsetInches, 0);
    const cx = Math.min(bb.x + bb.w, Math.max(bb.x, hinge.x));
    const cy = Math.min(bb.y + bb.h, Math.max(bb.y, hinge.y));
    const dist = Math.hypot(cx - hinge.x, cy - hinge.y);
    if (dist < 1e-6) return -1;
    const dx = (cx - hinge.x) / dist;
    const dy = (cy - hinge.y) / dist;
    if (dx * wall.n.x + dy * wall.n.y < -0.01 || dx * wall.d.x + dy * wall.d.y < -0.01) continue;
    const gap = dist - DOOR_ARC;
    if (tightest === null || gap < tightest) tightest = gap;
  }
  return tightest;
}

function fits(ctx: Ctx, item: CatalogItem, body: OBox, zone: OBox, ignore?: PlacedItem) {
  if (!onFloor(body, ctx.floor) || !onFloor(zone, ctx.floor)) return false;
  if (ctx.doors.some((d) => boxesOverlap(d, body))) return false;
  if (!ctx.relaxDoorPassage && item.mount === "floor" && item.category !== "tech_decor") {
    const gap = doorSwingGap(ctx, body);
    if (gap !== null && gap < MIN_PASSAGE) return false;
  }
  // A desk's knee space is where the chair goes, so it must not sit in a door swing either.
  if (item.category === "desk" && ctx.doors.some((d) => boxesOverlap(d, zone))) return false;
  if (item.tall && ctx.windows.some((w) => boxesOverlap(w, body))) return false;
  for (const p of bodies(ctx)) {
    if (p === ignore) continue;
    if (boxesOverlap(p.box, body) || boxesOverlap(p.clearance, body) || boxesOverlap(p.box, zone)) return false;
  }
  return true;
}

/** Higher is better. Encodes the "good room" rules per category. */
function score(ctx: Ctx, item: CatalogItem, s: Segment, u: number, body: OBox): number {
  const { openings, placed } = ctx;
  const len = s.length;
  const along = body.w;
  const mid = u + along / 2;
  const onWall = openings.filter((o) => o.wall === s.id);
  const windowsHere = onWall.filter((o) => o.kind === "window");
  const doorHere = onWall.some((o) => o.kind === "door");
  const corner = u === 0 || Math.abs(u + along - len) < 0.5 ? 6 : 0;
  let sc = ctx.rng() * ctx.jitter;

  const nearestWindow = () => {
    let best = Infinity;
    for (const w of ctx.windows) best = Math.min(best, centreDist(w, body));
    return best;
  };

  switch (item.category) {
    case "desk": {
      // Daylight first: under a window, else side-lit from a neighbouring wall.
      const under = windowsHere.find((o) => mid >= o.offsetInches && mid <= o.offsetInches + o.widthInches);
      if (under) sc += 40 - Math.abs(mid - (under.offsetInches + under.widthInches / 2)) * 0.3;
      else if (Number.isFinite(nearestWindow())) sc += 20 - nearestWindow() * 0.1;
      if (doorHere) sc -= 10;
      sc += corner * 0.5;
      break;
    }
    case "bed_sofa": {
      // Centred on a calm wall: no door, ideally no window.
      sc += 30 - Math.abs(mid - len / 2) * 0.2;
      if (doorHere) sc -= 25;
      if (windowsHere.length) sc -= 8;
      const desk = placed.find((p) => p.item.category === "desk");
      if (desk) sc += Math.min(centreDist(desk.box, body), 180) * 0.05;
      break;
    }
    case "storage": {
      sc += corner * 2;
      if (doorHere) sc -= 6;
      const desk = placed.find((p) => p.item.category === "desk");
      if (desk && item.widthInches < 24) sc += 20 - centreDist(desk.box, body) * 0.15; // drawer pedestals live by the desk
      break;
    }
    case "lighting": {
      // Floor lamps go in a corner beside something to read on.
      sc += corner * 3;
      const seat = placed.find((p) => p.item.category === "bed_sofa" || (p.item.category === "seating" && p.item.mount === "floor"));
      if (seat) sc += 20 - centreDist(seat.box, body) * 0.15;
      break;
    }
    case "seating": {
      sc += corner;
      const lamp = placed.find((p) => p.item.category === "lighting" && p.item.mount === "floor");
      if (lamp) sc += 10 - centreDist(lamp.box, body) * 0.1;
      break;
    }
    case "tech_decor": {
      // Plants chase the light.
      const w = nearestWindow();
      sc += Number.isFinite(w) ? 30 - w * 0.2 : corner;
      break;
    }
    case "rug":
      break;
  }
  return sc;
}

/** Backs a piece onto the best free stretch of any straight wall, angled walls included. */
function placeOnWall(ctx: Ctx, item: CatalogItem, bias?: (body: OBox) => number): PlacedItem | null {
  const along = item.widthInches;
  const deep = item.depthInches;
  const front = FRONT_CLEARANCE[item.category];
  let best: { s: number; p: PlacedItem; wall: string; u: number } | null = null;

  for (const seg of ctx.segments) {
    if (seg.curved) continue;
    const len = seg.length;
    if (along > len) continue;
    const last = Math.floor((len - along) * 100) / 100;
    const us = new Set<number>([0, last]);
    for (let u = 0; u <= last; u += 3) us.add(u);
    for (const u of us) {
      const body = frameBox(seg, u, 0, along, deep);
      const clearance = frameBox(seg, u, 0, along, deep + front);
      if (!fits(ctx, item, body, clearance)) continue;
      const s = score(ctx, item, seg, u, body) + (bias ? bias(body) : 0);
      if (!best || s > best.s) best = { s, wall: seg.id, u, p: finish(item, body, clearance, seg.id) };
    }
  }
  if (!best) return null;
  ctx.local.set(item.id, { wall: best.wall, u: best.u, along, deep });
  return best.p;
}

/** Slides a task chair into the knee space of the desk. */
function placeTucked(ctx: Ctx, item: CatalogItem): PlacedItem | null {
  const desk = ctx.placed.find((p) => p.item.category === "desk");
  const loc = desk && ctx.local.get(desk.item.id);
  const seg = loc && ctx.byId.get(loc.wall);
  if (!desk || !loc || !seg) return placeOnWall(ctx, item); // no desk: stand it against a wall
  const along = Math.min(item.widthInches, loc.along);
  const u = loc.u + (loc.along - along) / 2;
  const v = Math.max(0, loc.deep - TUCK);
  const body = frameBox(seg, u, v, along, item.depthInches);
  if (!onFloor(body, ctx.floor)) return null;
  // The chair lives inside the desk's own clearance, so only check other pieces.
  for (const p of bodies(ctx)) {
    if (p === desk) continue;
    if (boxesOverlap(p.box, body) || boxesOverlap(p.clearance, body)) return null;
  }
  if (ctx.doors.some((d) => boxesOverlap(d, body))) return null;
  return finish(item, body, body, loc.wall);
}

function placeOnSurface(ctx: Ctx, item: CatalogItem): PlacedItem | null {
  const hosts = ctx.placed
    .filter((p) => (p.item.category === "desk" || p.item.category === "storage") && ctx.local.has(p.item.id))
    .sort((a, b) => {
      const pref = (p: PlacedItem) => ((p.item.category === "storage") === prefersStorageTop(item) ? 0 : 1);
      return pref(a) - pref(b);
    });

  for (const host of hosts) {
    const loc = ctx.local.get(host.item.id);
    const seg = loc && ctx.byId.get(loc.wall);
    if (!loc || !seg || item.depthInches > loc.deep || item.widthInches + 2 > loc.along) continue;
    const used = ctx.shelves.get(host.item.id) ?? [];
    const w = item.widthInches;
    const centre = Math.round((loc.along - w) / 2);
    const tries = isScreen(item) && item.category !== "lighting"
      ? [centre]
      : [1, loc.along - w - 1, ...Array.from({ length: Math.floor(loc.along / 2) }, (_, i) => 1 + i * 2)];
    for (const t of tries) {
      if (t < 0 || t + w > loc.along) continue;
      if (used.some(([a, b]) => t < b + 1 && t + w + 1 > a)) continue;
      used.push([t, t + w]);
      ctx.shelves.set(host.item.id, used);
      const body = frameBox(seg, loc.u + t, 1, w, item.depthInches);
      return finish(item, body, body, loc.wall, host.item.id);
    }
  }
  return null;
}

/** Rugs float: centred under the sofa or bed if there is one, else under the desk zone, else the floor. */
function placeRug(ctx: Ctx, item: CatalogItem, at?: Pt): PlacedItem | null {
  const { bounds } = ctx.floor;
  const anchor =
    ctx.placed.find((p) => p.item.category === "bed_sofa") ?? ctx.placed.find((p) => p.item.category === "desk");
  const cx = at ? at.x : anchor ? anchor.clearance.cx : bounds.x + bounds.w / 2;
  const cy = at ? at.y : anchor ? anchor.clearance.cy : bounds.y + bounds.h / 2;
  // A second rug lies beside the first, never on it.
  const rugs = at ? ctx.placed.filter((p) => p.item.mount === "underlay") : [];
  let best: { s: number; p: PlacedItem } | null = null;

  for (const turned of [false, true]) {
    const w = turned ? item.depthInches : item.widthInches;
    const h = turned ? item.widthInches : item.depthInches;
    if (w > bounds.w || h > bounds.h) continue;
    for (let x = bounds.x; x <= bounds.x + bounds.w - w; x += 6) {
      for (let y = bounds.y; y <= bounds.y + bounds.h - h; y += 6) {
        // Rugs lie square to the sheet; an angled rug reads as a mistake on a plan.
        const box: OBox = { cx: x + w / 2, cy: y + h / 2, w: item.widthInches, h: item.depthInches, a: turned ? Math.PI / 2 : 0 };
        if (ctx.doors.some((d) => boxesOverlap(d, box))) continue; // a door must never catch on a rug
        if (!onFloor(box, ctx.floor)) continue;
        if (rugs.some((r) => boxesOverlap(r.box, box))) continue;
        const s = -Math.hypot(box.cx - cx, box.cy - cy) + ctx.rng() * ctx.jitter;
        if (!best || s > best.s) best = { s, p: finish(item, box, box, null) };
      }
    }
  }
  return best?.p ?? null;
}

function place(ctx: Ctx, item: CatalogItem): PlacedItem | null {
  switch (item.mount) {
    case "underlay":
      return placeRug(ctx, item);
    case "surface":
      return placeOnSurface(ctx, item);
    case "tuck":
      return placeTucked(ctx, item);
    case "floor":
      return placeOnWall(ctx, item);
  }
}

/* ───────────────────────────── Zones ───────────────────────────── */

/** Distance between a sofa's front and the seats facing it, inches. */
const CONVERSATION_GAP = 36;
/** Space between a sofa and the lamp or plant at its end, inches. */
const END_GAP = 4;

type ZoneRole = "rug" | "sofa" | "chair" | "lamp" | "chair2" | "plant" | "console";

const ROLE_NAME: Record<ZoneRole, string> = {
  rug: "area rug",
  sofa: "sofa",
  chair: "lounge chair",
  lamp: "floor lamp",
  chair2: "second lounge chair",
  plant: "plant",
  console: "console shelf",
};

/** Structural pieces and the rug come first, so a tight budget keeps them and trims the dressing. */
const ROLE_ORDER: ZoneRole[] = ["rug", "sofa", "chair", "lamp", "chair2", "plant", "console"];
/** What each role should cost, relative to the money left for the second zone. */
const ROLE_WEIGHT: Record<ZoneRole, number> = { rug: 0.2, sofa: 0.35, chair: 0.16, lamp: 0.1, chair2: 0.16, plant: 0.06, console: 0.12 };

type ZoneKit = Partial<Record<ZoneRole, CatalogItem>>;

/** Whether a catalog piece can play a role in the lounge. */
const ROLE_FITS: Record<ZoneRole, (i: CatalogItem) => boolean> = {
  rug: (i) => i.mount === "underlay",
  sofa: (i) => i.category === "bed_sofa" && i.depthInches <= 42 && i.widthInches >= 60,
  chair: (i) => i.category === "seating" && i.mount === "floor",
  chair2: (i) => i.category === "seating" && i.mount === "floor",
  lamp: (i) => i.category === "lighting" && i.mount === "floor",
  plant: (i) => i.category === "tech_decor" && i.mount === "floor",
  console: (i) => i.category === "storage",
};

/** The angle the room's walls mostly run at, folded into a quarter turn: 0 for any plain rectangle. */
function dominantAngle(segments: readonly Segment[]): number {
  let sx = 0;
  let sy = 0;
  for (const s of segments) {
    if (s.curved) continue;
    const phi = Math.atan2(s.d.y, s.d.x);
    sx += s.length * Math.cos(4 * phi);
    sy += s.length * Math.sin(4 * phi);
  }
  if (Math.hypot(sx, sy) < 1e-6) return 0;
  let t = Math.atan2(sy, sx) / 4;
  if (t < 0) t += Math.PI / 2;
  return t < 1e-6 || t > Math.PI / 2 - 1e-6 ? 0 : t;
}

function inBox(p: Pt, b: OBox, pad: number): boolean {
  const c = Math.cos(b.a);
  const s = Math.sin(b.a);
  const dx = p.x - b.cx;
  const dy = p.y - b.cy;
  return Math.abs(dx * c + dy * s) <= b.w / 2 + pad && Math.abs(-dx * s + dy * c) <= b.h / 2 + pad;
}

function wallDistance(p: Pt, outline: readonly Pt[]): number {
  let d = Infinity;
  for (let i = 0; i < outline.length; i++) d = Math.min(d, pointSegmentDistance(p, outline[i]!, outline[(i + 1) % outline.length]!));
  return d;
}

/** The middle of the floor nobody is using: `margin` clear of every wall and of every piece with its working clearance. */
function openFloorCentre(ctx: Ctx, margin: number): Pt {
  const b = ctx.floor.bounds;
  const live = bodies(ctx);
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let x = b.x + 6; x < b.x + b.w; x += 12) {
    for (let y = b.y + 6; y < b.y + b.h; y += 12) {
      const p = { x, y };
      if (!pointInPolygon(p, ctx.floor.outline) || wallDistance(p, ctx.floor.outline) < margin) continue;
      if (live.some((q) => inBox(p, q.box, margin) || inBox(p, q.clearance, margin))) continue;
      sx += x;
      sy += y;
      n++;
    }
  }
  return n ? { x: sx / n, y: sy / n } : { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

/** One piece of the island in the island's own frame: `u` runs across it, `v` runs toward the seats' front. */
interface IslandPart {
  item: CatalogItem;
  u: number;
  v: number;
  /** Turn from the island's facing: 0 faces the same way, π faces back. A rug turns a quarter. */
  r: number;
  rug?: boolean;
}

interface IslandPlan {
  parts: IslandPart[];
  /** The furniture's own bounds in the island's frame. The rug is walkable, so walkways are measured from these. */
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  /** How far the rug falls short of the seating it should lie under, inches. */
  overhang: number;
}

/** Lays the island out in its own frame: a sofa (or lead chair) backs it, seats face it, a console divides its back. */
function planIsland(kit: ZoneKit, turned: boolean): IslandPlan | null {
  const anchor = kit.sofa ?? kit.chair;
  if (!anchor) return null;
  const opp = (kit.sofa ? [kit.chair, kit.chair2] : [kit.chair2]).filter((i): i is CatalogItem => Boolean(i));
  const parts: IslandPart[] = [{ item: anchor, u: 0, v: 0, r: 0 }];
  const oppDepth = Math.max(0, ...opp.map((o) => o.depthInches));
  opp.forEach((o, i) => {
    const spread = Math.max(o.widthInches / 2 + 6, anchor.widthInches / 4);
    const u = opp.length === 1 ? 0 : i === 0 ? -spread : spread;
    parts.push({ item: o, u, v: anchor.depthInches / 2 + CONVERSATION_GAP + o.depthInches / 2, r: Math.PI });
  });
  const back = -anchor.depthInches / 2;
  const { lamp, plant } = kit;
  if (lamp) parts.push({ item: lamp, u: anchor.widthInches / 2 + lamp.widthInches / 2 + END_GAP, v: back + lamp.depthInches / 2, r: 0 });
  if (plant) parts.push({ item: plant, u: -(anchor.widthInches / 2 + plant.widthInches / 2 + END_GAP), v: back + plant.depthInches / 2, r: 0 });
  if (kit.console && kit.sofa) parts.push({ item: kit.console, u: 0, v: back - kit.console.depthInches / 2 - END_GAP, r: Math.PI });

  const seatSpan = opp.length ? anchor.depthInches + CONVERSATION_GAP + oppDepth : anchor.depthInches + 30;
  let overhang = 0;
  if (kit.rug) {
    const ru = turned ? kit.rug.depthInches : kit.rug.widthInches;
    const rv = turned ? kit.rug.widthInches : kit.rug.depthInches;
    overhang = Math.max(0, anchor.widthInches + 12 - ru) + Math.max(0, seatSpan - rv) * 0.5;
    parts.unshift({ item: kit.rug, u: 0, v: back + seatSpan / 2, r: turned ? Math.PI / 2 : 0, rug: true });
  }

  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (const p of parts) {
    if (p.rug) continue;
    const hw = p.item.widthInches / 2;
    const hh = p.item.depthInches / 2;
    u0 = Math.min(u0, p.u - hw);
    u1 = Math.max(u1, p.u + hw);
    v0 = Math.min(v0, p.v - hh);
    v1 = Math.max(v1, p.v + hh);
  }
  return { parts, u0, u1, v0, v1, overhang };
}

/**
 * Floats a lounge island in the middle of the room, square to the room's dominant wall angle,
 * with `ISLAND_WALKWAY` of clear floor on every side, clear of every piece's working space and of every door swing.
 * Returns null when no spot on the floor clears all of that.
 */
function placeIsland(ctx: Ctx, kit: ZoneKit, target: Pt): PlacedItem[] | null {
  const plans = [false, true].map((t) => planIsland(kit, t)).filter((p): p is IslandPlan => p !== null);
  if (plans.length === 0) return null;
  const theta = dominantAngle(ctx.segments);
  const b = ctx.floor.bounds;
  const win = ctx.windows[0];
  const bed = ctx.placed.find((p) => p.item.category === "bed_sofa");
  // The island looks out toward the window; with none, it turns its back on the bed.
  const toward = (x: number, y: number) =>
    win ? { x: win.cx - x, y: win.cy - y } : bed ? { x: x - bed.box.cx, y: y - bed.box.cy } : null;

  // How far each spot on the floor is from the walls: a cheap way to rule most of the room out.
  const spots: { c: Pt; wall: number }[] = [];
  for (let x = b.x; x <= b.x + b.w; x += 6) {
    for (let y = b.y; y <= b.y + b.h; y += 6) {
      const c = { x, y };
      if (pointInPolygon(c, ctx.floor.outline)) spots.push({ c, wall: wallDistance(c, ctx.floor.outline) });
    }
  }

  // Score every spot cheaply, then test the best ones until one is clear.
  const cands: { c: Pt; gA: number; plan: IslandPlan; score: number }[] = [];
  for (const plan of plans) {
    const need = Math.min(plan.u1 - plan.u0, plan.v1 - plan.v0) / 2 + ISLAND_WALKWAY;
    for (let k = 0; k < 4; k++) {
      const gA = theta + (k * Math.PI) / 2;
      const f = { x: -Math.sin(gA), y: Math.cos(gA) };
      for (const { c, wall } of spots) {
        if (wall < need) continue;
        let score = -Math.hypot(c.x - target.x, c.y - target.y) - plan.overhang;
        const look = toward(c.x, c.y);
        if (look) score += ((f.x * look.x + f.y * look.y) / (Math.hypot(look.x, look.y) || 1)) * 40;
        cands.push({ c, gA, plan, score });
      }
    }
  }
  cands.sort((p, q) => q.score - p.score);

  const live = bodies(ctx);
  const rugs = ctx.placed.filter((p) => p.item.mount === "underlay");
  for (const { c, gA, plan } of cands) {
    // The candidate is the furniture's centre; the rug may reach past it into the walkway.
    const cu = (plan.u0 + plan.u1) / 2;
    const cv = (plan.v0 + plan.v1) / 2;
    const eu = { x: Math.cos(gA), y: Math.sin(gA) };
    const ev = { x: -Math.sin(gA), y: Math.cos(gA) };
    const boxOf = (part: IslandPart): OBox => ({
      cx: c.x + (part.u - cu) * eu.x + (part.v - cv) * ev.x,
      cy: c.y + (part.u - cu) * eu.y + (part.v - cv) * ev.y,
      w: part.item.widthInches,
      h: part.item.depthInches,
      a: gA + part.r,
    });
    const walk: OBox = { cx: c.x, cy: c.y, w: plan.u1 - plan.u0 + 2 * ISLAND_WALKWAY, h: plan.v1 - plan.v0 + 2 * ISLAND_WALKWAY, a: gA };
    if (!onFloor(walk, ctx.floor)) continue;
    if (ctx.doors.some((d) => boxesOverlap(d, walk))) continue;
    if (live.some((p) => boxesOverlap(p.box, walk) || boxesOverlap(p.clearance, walk))) continue;
    const rugPart = plan.parts.find((p) => p.rug);
    if (rugPart) {
      const rb = boxOf(rugPart);
      if (!onFloor(rb, ctx.floor) || ctx.doors.some((d) => boxesOverlap(d, rb)) || rugs.some((r) => boxesOverlap(r.box, rb))) continue;
    }

    return plan.parts.map((part) => {
      const box = boxOf(part);
      const { cx, cy, a } = box;
      const front = part.rug ? 0 : FRONT_CLEARANCE[part.item.category];
      const clearance: OBox = front
        ? { cx: cx - Math.sin(a) * (front / 2), cy: cy + Math.cos(a) * (front / 2), w: box.w, h: box.h + front, a }
        : box;
      return { ...finish(part.item, box, clearance, null), zone: "lounge" as const };
    });
  }
  return null;
}

/** The lounge corner for rooms too snug for an island: a chair and lamp on the wall, a rug laid toward the open floor. */
function placeCorner(ctx: Ctx, kit: ZoneKit, target: Pt): PlacedItem[] {
  const out: PlacedItem[] = [];
  const keep = (p: PlacedItem | null) => {
    if (!p) return null;
    const tagged: PlacedItem = { ...p, zone: "lounge" };
    ctx.placed.push(tagged);
    out.push(tagged);
    return tagged;
  };
  const near = (pt: Pt, k: number) => (body: OBox) => -Math.hypot(body.cx - pt.x, body.cy - pt.y) * k;
  const seatItem = kit.chair ?? kit.chair2 ?? kit.sofa;
  const seat = seatItem ? keep(placeOnWall(ctx, seatItem, near(target, 0.2))) : null;
  if (kit.lamp) keep(placeOnWall(ctx, kit.lamp, seat ? near({ x: seat.box.cx, y: seat.box.cy }, 0.5) : undefined));
  if (kit.rug) {
    const at = seat ? { x: (seat.clearance.cx + target.x) / 2, y: (seat.clearance.cy + target.y) / 2 } : target;
    keep(placeRug(ctx, kit.rug, at));
  }
  // A rug lies under everything else, so it leads the draw order.
  return out.sort((a, b) => Number(b.item.mount === "underlay") - Number(a.item.mount === "underlay"));
}

interface ZoneResult {
  placed: PlacedItem[];
  island: boolean;
  trims: ZoneTrim[];
}

/**
 * Furnishes the floor beyond the walls. Compact rooms get nothing. Medium rooms get a lounge corner;
 * from 220 sq ft the lounge floats as an island, and rooms over 260 sq ft are planned as three zones:
 * work and storage on the perimeter, sleep, and the island between them.
 */
function furnishZones(
  ctx: Ctx,
  tier: SizeTier,
  areaSqFt: number,
  pool: { used: ReadonlySet<string>; styled: readonly CatalogItem[]; exact: readonly CatalogItem[] | null; remaining: number },
): ZoneResult {
  if (tier === "compact") return { placed: [], island: false, trims: [] };
  const wantsIsland = areaSqFt >= ISLAND_FROM_SQFT;
  const zoneName: ZoneTrim["zone"] = wantsIsland ? "Lounge island" : "Lounge corner";
  const wanted: ZoneRole[] = wantsIsland
    ? tier === "large"
      ? ROLE_ORDER
      : ROLE_ORDER.filter((r) => r !== "console")
    : ["rug", "chair", "lamp"];

  // Choose the pieces: from the exact list when there is one, else by price against what is left.
  const kit: ZoneKit = {};
  const unaffordable: ZoneRole[] = [];
  const taken = new Set<string>();
  let left = pool.remaining;
  const cheapestOf = (role: ZoneRole) => {
    const prices = (pool.exact ?? pool.styled).filter((i) => ROLE_FITS[role](i) && !pool.used.has(i.id)).map((i) => i.price);
    return prices.length ? Math.min(...prices) : 0;
  };
  // What the rest of the core set (rug, a seat, a lamp) needs at minimum, so no one piece spends all of it.
  const coreAfter = (idx: number) => {
    const later = wanted.slice(idx + 1);
    const seat = later.includes("sofa") || later.includes("chair") ? Math.min(...(["sofa", "chair"] as ZoneRole[]).filter((r) => later.includes(r)).map(cheapestOf)) : 0;
    return (later.includes("rug") ? cheapestOf("rug") : 0) + seat + (later.includes("lamp") ? cheapestOf("lamp") : 0);
  };
  wanted.forEach((role, idx) => {
    const cands = (pool.exact ?? pool.styled).filter((i) => ROLE_FITS[role](i) && !pool.used.has(i.id) && !taken.has(i.id));
    if (cands.length === 0) return;
    const affordable = pool.exact ? cands : cands.filter((i) => i.price <= left);
    if (affordable.length === 0) {
      unaffordable.push(role);
      return;
    }
    // An exact list is placed as given. Otherwise: the piece nearest this role's share of the money,
    // leaning toward the cheaper side when that keeps the rest of the core set affordable.
    const lean = Math.min(...affordable.map((i) => i.price));
    const aim = Math.max(lean, Math.min(pool.remaining * ROLE_WEIGHT[role], left - coreAfter(idx)));
    const pick = pool.exact ? affordable[0]! : rank(affordable, aim)[0]!;
    kit[role] = pick;
    taken.add(pick.id);
    left -= pick.price;
  });
  // A lamp, plant or shelf without anywhere to sit is not a zone: keep the rug, and say the rest was left out.
  if (!kit.sofa && !kit.chair && !kit.chair2) {
    for (const r of ["lamp", "plant", "console"] as ZoneRole[]) {
      if (kit[r]) {
        delete kit[r];
        unaffordable.push(r);
      }
    }
  }
  const chosen = ROLE_ORDER.filter((r) => kit[r]);
  if (chosen.length === 0) {
    return { placed: [], island: false, trims: unaffordable.length ? [{ zone: zoneName, left: unaffordable.map((r) => ROLE_NAME[r]), kept: [], reason: "budget" }] : [] };
  }

  const target = openFloorCentre(ctx, ISLAND_WALKWAY);
  const trimsFor = (placed: PlacedItem[], island: boolean): ZoneTrim[] => {
    const here = new Set(placed.map((p) => p.item.id));
    const keptRoles = chosen.filter((r) => here.has(kit[r]!.id));
    const shed = chosen.filter((r) => !here.has(kit[r]!.id));
    const zone: ZoneTrim["zone"] = island ? "Lounge island" : "Lounge corner";
    const out: ZoneTrim[] = [];
    if (unaffordable.length) out.push({ zone, left: unaffordable.map((r) => ROLE_NAME[r]), kept: keptRoles.map((r) => ROLE_NAME[r]), reason: "budget" });
    if (shed.length) out.push({ zone, left: shed.map((r) => ROLE_NAME[r]), kept: keptRoles.map((r) => ROLE_NAME[r]), reason: "space" });
    return out;
  };

  if (wantsIsland) {
    // Shed the dressing first, then the rest, until what is left fits with a clear walkway all round.
    const attempt: ZoneKit = { ...kit };
    const order: ZoneRole[] = ["plant", "console", "chair2", "lamp", ...(kit.sofa ? (["chair"] as ZoneRole[]) : [])];
    for (let i = 0; i <= order.length; i++) {
      const placed = placeIsland(ctx, attempt, target);
      if (placed) {
        ctx.placed.push(...placed);
        return { placed, island: true, trims: trimsFor(placed, true) };
      }
      const next = order.find((r) => attempt[r]);
      if (!next) break;
      delete attempt[next];
    }
  }
  // No island (or too small a room for one): a lounge corner on the walls.
  const corner = placeCorner(ctx, kit, target);
  return { placed: corner, island: false, trims: trimsFor(corner, false) };
}

/* ───────────────────────────── Selection ───────────────────────────── */

/** Every item in the catalog that matches the style and costs no more than the budget. */
export function filterCatalog(style: Style | "Any", budget: number, catalog: readonly CatalogItem[] = CATALOG) {
  return catalog.filter((i) => (style === "Any" || i.styles.includes(style)) && i.price <= budget);
}

/** Ranks candidates by how close their price sits to the slot's share of the budget. */
function rank(cands: CatalogItem[], target: number) {
  const t = Math.max(1, target);
  return [...cands].sort((a, b) => {
    const da = Math.abs(Math.log(a.price / t)) + (a.price > t ? 0.15 : 0);
    const db = Math.abs(Math.log(b.price / t)) + (b.price > t ? 0.15 : 0);
    return da - db || a.price - b.price || a.id.localeCompare(b.id);
  });
}

/* ───────────────────────────── Public API ───────────────────────────── */

export function generateRoom(spec: RoomSpec): RoomLayout {
  const seed = (spec.seed ?? 0) >>> 0;
  const { vertices, segments, floor, openings, budget, warnings } = normalise(spec);
  const byId = new Map(segments.map((s) => [s.id, s]));
  const { doors, windows } = keepOutZones(openings, byId);
  const ctx: Ctx = {
    floor,
    segments,
    byId,
    openings,
    doors,
    windows,
    placed: [],
    rng: mulberry32(seed || 0x9e3779b9),
    jitter: seed === 0 ? 0 : 14,
    shelves: new Map(),
    local: new Map(),
  };

  const styled = CATALOG.filter((i) => spec.style === "Any" || i.styles.includes(spec.style));
  const locked = new Set(spec.lockedIds ?? []);
  const used = new Set<string>();
  const skipped: SkippedSlot[] = [];
  let remaining = budget;

  const cheapest = (cat: CatalogCategory) =>
    Math.min(...styled.filter((i) => i.category === cat && !used.has(i.id)).map((i) => i.price));

  const exact = spec.exactIds
    ? spec.exactIds.map((id) => CATALOG_INDEX[id]).filter((i): i is CatalogItem => Boolean(i))
    : null;

  const ownedCats = new Map<CatalogCategory, OwnedKey>();
  for (const k of new Set(spec.owned ?? [])) if (OWNED_KEYS.includes(k)) ownedCats.set(OWNED_CATEGORY[k], k);

  const areaSqFt = Math.abs(signedArea(floor.outline)) / 144;
  const tier = sizeTier(areaSqFt);
  // Rooms past compact set money aside for a second zone, as long as the cap still covers a bed, desk and chair twice over.
  const leanBase = (["desk", "seating", "bed_sofa"] as CatalogCategory[])
    .filter((c) => !ownedCats.has(c))
    .reduce((sum, c) => sum + (Number.isFinite(cheapest(c)) ? cheapest(c) : 0), 0);
  const zoneShare = tier === "large" ? 0.3 : tier === "medium" ? (areaSqFt >= ISLAND_FROM_SQFT ? 0.24 : 0.14) : 0;
  const zoneReserve = exact ? 0 : Math.max(0, Math.min(budget * zoneShare, budget - leanBase * 1.25));

  SLOTS.forEach((slot, idx) => {
    const ownedKey = ownedCats.get(slot.category);
    if (ownedKey) {
      // Something the person already has: real floor space, no cost, no shopping row.
      for (const relax of [false, true]) {
        ctx.relaxDoorPassage = relax;
        for (const id of OWNED_STAND_INS[ownedKey]) {
          const item = CATALOG_INDEX[id];
          if (!item || used.has(id)) continue;
          const p = place(ctx, item);
          if (p) {
            ctx.relaxDoorPassage = false;
            ctx.placed.push({ ...p, owned: true });
            used.add(id);
            return;
          }
        }
      }
      ctx.relaxDoorPassage = false;
      skipped.push({ category: slot.category, reason: "space" });
      return;
    }
    if (exact) {
      const wanted = exact.filter((i) => i.category === slot.category && !used.has(i.id));
      // A task chair fills the chair slot before any lounge chair does: the lounge zone claims the rest.
      if (slot.category === "seating") wanted.sort((a, b) => Number(a.mount === "floor") - Number(b.mount === "floor"));
      if (wanted.length === 0) return;
      for (const item of wanted) {
        const p = place(ctx, item);
        if (p) {
          ctx.placed.push(p);
          used.add(item.id);
          remaining -= item.price;
          return;
        }
      }
      if (OWNED_KEYS.some((k) => OWNED_CATEGORY[k] === slot.category)) {
        ctx.relaxDoorPassage = true;
        for (const item of wanted) {
          const p = place(ctx, item);
          if (p) {
            ctx.relaxDoorPassage = false;
            ctx.placed.push(p);
            used.add(item.id);
            remaining -= item.price;
            return;
          }
        }
        ctx.relaxDoorPassage = false;
      }
      skipped.push({ category: slot.category, reason: wanted.every((i) => i.mount === "surface") ? "no_surface" : "space" });
      return;
    }
    const later = SLOTS.slice(idx + 1);
    const weightLeft = SLOTS.slice(idx).reduce((s, x) => s + x.weight, 0);
    // Hold back enough for the required slots still to come.
    const reserve = later
      .filter((s) => s.required && !ctx.placed.some((p) => p.item.category === s.category))
      .reduce((s, x) => s + (Number.isFinite(cheapest(x.category)) ? cheapest(x.category) : 0), 0);
    const spendable = Math.max(0, remaining - zoneReserve - reserve);
    const target = (Math.max(0, remaining - zoneReserve) * slot.weight) / weightLeft;

    const inCategory = styled.filter((i) => i.category === slot.category && !used.has(i.id));
    if (inCategory.length === 0) {
      skipped.push({ category: slot.category, reason: "style" });
      return;
    }
    const hasScreen = ctx.placed.some((p) => isScreen(p.item));
    const affordable = inCategory.filter((i) => i.price <= spendable && !(hasScreen && isScreen(i)));
    if (affordable.length === 0 && !slot.required) {
      skipped.push({ category: slot.category, reason: "budget" });
      return;
    }

    let order = rank(affordable, target);
    // Variation: on a shuffle, lift one of the three closest matches to the front.
    if (seed !== 0 && order.length > 1) {
      const pick = Math.floor(ctx.rng() ** 1.5 * Math.min(3, order.length));
      const [chosen] = order.splice(pick, 1);
      if (chosen) order.unshift(chosen);
    }
    const lockedHere = order.filter((i) => locked.has(i.id));
    if (lockedHere.length) order = [...lockedHere, ...order.filter((i) => !locked.has(i.id))];

    let failure: SkippedSlot["reason"] = "space";
    for (const item of order) {
      const p = place(ctx, item);
      if (p) {
        ctx.placed.push(p);
        used.add(item.id);
        remaining -= item.price;
        return;
      }
      if (item.mount === "surface") failure = "no_surface";
    }
    if (slot.required) {
      // An essential is never dropped to hit a number: take the leanest piece that fits,
      // even over the cap, and let `overBy` say so.
      const rest = inCategory
        .filter((i) => !order.includes(i))
        .sort((a, b) => a.price - b.price || a.id.localeCompare(b.id));
      const lean = [...order].sort((a, b) => a.price - b.price || a.id.localeCompare(b.id));
      for (const item of [...lean, ...rest]) {
        const p = place(ctx, item);
        if (p) {
          ctx.placed.push(p);
          used.add(item.id);
          remaining -= item.price;
          return;
        }
      }
      // Last resort for an essential: a tight door passage beats a room with no bed, desk or chair.
      ctx.relaxDoorPassage = true;
      for (const item of [...lean, ...rest]) {
        const p = place(ctx, item);
        if (p) {
          ctx.relaxDoorPassage = false;
          ctx.placed.push(p);
          used.add(item.id);
          remaining -= item.price;
          return;
        }
      }
      ctx.relaxDoorPassage = false;
    }
    skipped.push({ category: slot.category, reason: failure });
  });

  // Past a compact room, the floor beyond the walls gets a second zone.
  const lounge = furnishZones(ctx, tier, areaSqFt, { used, styled, exact, remaining });
  for (const p of lounge.placed) {
    if (!ctx.placed.includes(p)) ctx.placed.push(p);
    used.add(p.item.id);
  }
  // An exact list can hold more small pieces than the slots have room for (a desk with a monitor, keyboard,
  // pad and lamp). Whatever is still unplaced gets one more try, so the plan carries the whole list when the floor allows.
  if (exact) {
    for (const item of exact) {
      if (used.has(item.id)) continue;
      const p = place(ctx, item);
      if (!p) continue;
      ctx.placed.push(p);
      used.add(item.id);
    }
  }
  const zones: ZoneSummary[] = [];
  const workIds = ctx.placed.filter((p) => !p.zone && (p.item.category === "desk" || (p.item.mount === "tuck" && p.item.category === "seating"))).map((p) => p.item.id);
  if (workIds.length) zones.push({ id: "work", label: "Work zone", itemIds: workIds });
  const sleepIds = ctx.placed.filter((p) => !p.zone && (p.item.category === "bed_sofa" || p.item.mount === "underlay")).map((p) => p.item.id);
  if (sleepIds.length) zones.push({ id: "sleep", label: "Sleep zone", itemIds: sleepIds });
  if (lounge.placed.length) zones.push({ id: "lounge", label: lounge.island ? "Lounge island" : "Lounge corner", itemIds: lounge.placed.map((p) => p.item.id) });

  const bought = ctx.placed.filter((p) => !p.owned);
  const total = bought.reduce((s, p) => s + p.item.price, 0);
  const essentials: EssentialStatus[] = OWNED_KEYS.map((key) => {
    const cat = OWNED_CATEGORY[key];
    const here = ctx.placed.find((p) => p.item.category === cat);
    if (here) return { key, label: OWNED_LABEL[key], state: here.owned ? "owned" : "kept" };
    const why = skipped.find((x) => x.category === cat)?.reason;
    return { key, label: OWNED_LABEL[key], state: "missing", ...(why ? { reason: why } : {}) };
  });
  const overBy = Math.max(0, total - budget);
  return {
    seed,
    style: spec.style,
    budget,
    vertices,
    segments,
    outline: floor.outline,
    areaInches: Math.abs(signedArea(floor.outline)),
    bounds: floor.bounds,
    widthInches: floor.bounds.w,
    lengthInches: floor.bounds.h,
    openings,
    placed: ctx.placed,
    total,
    remaining: budget - total,
    overBy,
    essentials,
    fits: overBy === 0 && essentials.every((e) => e.state !== "missing"),
    skipped,
    keepOut: doors,
    warnings,
    areaSqFt,
    tier,
    zones,
    zoneTrims: lounge.trims,
  };
}

/**
 * A new variation of the same room. Pass the current layout (or its seed) to
 * step forward; pass `keepItems: true` to keep the same pieces and only move them.
 */
export function shuffleRoom(
  spec: RoomSpec,
  previous?: RoomLayout | number,
  options: { keepItems?: boolean } = {},
): RoomLayout {
  const prevSeed = typeof previous === "number" ? previous : previous?.seed ?? spec.seed ?? 0;
  const lockedIds =
    options.keepItems && typeof previous === "object" ? previous.placed.map((p) => p.item.id) : spec.lockedIds;
  return generateRoom({ ...spec, seed: nextSeed(prevSeed), lockedIds });
}

/** Every pair of floor footprints that overlap. Empty for any layout the engine produced. */
export function findCollisions(layout: RoomLayout): [string, string][] {
  const floor = layout.placed.filter((p) => p.item.mount === "floor" || p.item.mount === "tuck");
  const hits: [string, string][] = [];
  for (let i = 0; i < floor.length; i++) {
    for (let j = i + 1; j < floor.length; j++) {
      const a = floor[i];
      const b = floor[j];
      if (!a || !b || !boxesOverlap(a.box, b.box)) continue;
      // A task chair is meant to slide under its desk.
      const tucked =
        (a.item.mount === "tuck" && b.item.category === "desk") ||
        (b.item.mount === "tuck" && a.item.category === "desk");
      if (!tucked) hits.push([a.item.id, b.item.id]);
    }
  }
  return hits;
}

/** Every placed piece whose footprint leaves the floor or crosses a wall. Empty for any layout the engine produced. */
export function findWallClips(layout: RoomLayout): string[] {
  const floor: Floor = { outline: layout.outline, bounds: layout.bounds };
  return layout.placed.filter((p) => !onFloor(p.box, floor)).map((p) => p.item.id);
}

/** Comma-separated ids for `?room=` share links. */
export const layoutIds = (layout: RoomLayout) => layout.placed.map((p) => p.item.id).join(",");


/** The leanest bed, desk and chair in a style, ignoring fit. What the cap has to cover at minimum. */
export function leanestEssentials(style: Style | "Any", owned: readonly OwnedKey[] = []) {
  return OWNED_KEYS.filter((k) => !owned.includes(k)).reduce((sum, k) => {
    const prices = CATALOG.filter((i) => i.category === OWNED_CATEGORY[k] && (style === "Any" || i.styles.includes(style))).map(
      (i) => i.price,
    );
    return sum + (prices.length ? Math.min(...prices) : 0);
  }, 0);
}

export interface PlanStatus {
  tone: "ok" | "warn";
  /** What happened to the bed, desk and chair, such as `Bed kept • Desk kept • Chair owned`. Says nothing about money or walkways. */
  text: string;
  /** The money line on its own, such as `Under budget · $262.99 / $300`. */
  budget: { tone: "ok" | "warn"; text: string };
  /** A plain sentence explaining a warning. Empty when the plan is fine. */
  detail: string;
}

/**
 * Says what the plan kept and what it costs, or why no layout satisfies both
 * the floor and the budget. Used by the status bar so nothing is dropped quietly.
 */
export function planStatus(layout: RoomLayout, money: (n: number) => string): PlanStatus {
  const parts = layout.essentials.map((e) => {
    if (e.state === "kept") return `${e.label} kept`;
    if (e.state === "owned") return `${e.label} owned`;
    return e.reason === "style" ? `No ${e.label.toLowerCase()} in this style` : `${e.label} doesn\u2019t fit`;
  });
  const missing = layout.essentials.filter((e) => e.state === "missing");
  const text = parts.join(" \u2022 ");
  const budget: PlanStatus["budget"] =
    layout.overBy > 0
      ? { tone: "warn", text: `Over budget \u00b7 ${money(layout.total)} / ${money(layout.budget)}` }
      : { tone: "ok", text: `Under budget \u00b7 ${money(layout.total)} / ${money(layout.budget)}` };

  const names = (list: EssentialStatus[]) => list.map((e) => e.label.toLowerCase()).join(" and ");
  const details: string[] = [];
  if (missing.length) {
    const space = missing.filter((e) => e.reason !== "style");
    const style = missing.filter((e) => e.reason === "style");
    if (space.length) details.push(`No layout fits a ${names(space)} on this floorplan, whatever the budget. Try a larger room or mark it as owned.`);
    if (style.length) details.push(`${layout.style} has no ${names(style)} in the catalog yet. Pick another style.`);
  }
  if (layout.overBy > 0) {
    details.push(
      `No layout keeps a bed, desk and chair inside ${money(layout.budget)}. The leanest set that fits comes to ${money(layout.total)}, ${money(layout.overBy)} over. Raise the cap or mark a piece as already owned.`,
    );
  }
  return { tone: details.length ? "warn" : "ok", text, budget, detail: details.join(" ") };
}
