/**
 * COZE room engine: a deterministic layout and budget engine.
 *
 * Given a room (feet), its doors and windows, a style and a budget, it picks
 * catalog items that fit the money and the vibe, then places each one on a
 * collision-free footprint measured in inches.
 *
 * Coordinate system (plan view, inches):
 *   origin = north-west corner, x runs east along the room width,
 *   y runs south along the room length. Rects are { x, y, w, h } where
 *   w is the x extent and h the y extent.
 *
 * Opening offsets are measured along their wall from the wall's start:
 *   north and south walls from the west corner, east and west walls from
 *   the north corner.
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

export type Wall = "north" | "east" | "south" | "west";
export const WALLS: readonly Wall[] = ["north", "east", "south", "west"];

export interface Opening {
  kind: "door" | "window";
  wall: Wall;
  /** Distance from the wall's start corner to the near edge of the opening. */
  offsetInches: number;
  widthInches: number;
  /** Doors only. Defaults to "in", which reserves a swing square inside the room. */
  swing?: "in" | "out";
}

export interface RoomSpec {
  widthFt: number;
  lengthFt: number;
  openings: Opening[];
  /** A catalog style, or "Any" to mix every style. */
  style: Style | "Any";
  /** Hard ceiling in whole USD. The layout total never exceeds it. */
  budget: number;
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

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Degrees clockwise. 0 = back to the north wall, facing south. */
export type Rotation = 0 | 90 | 180 | 270;

export interface PlacedItem {
  item: CatalogItem;
  /** Top-left corner of the footprint, inches from the north-west corner. */
  x: number;
  y: number;
  /** Footprint after rotation. */
  w: number;
  h: number;
  rotation: Rotation;
  /** The wall the item backs onto. Null for rugs. */
  wall: Wall | null;
  /** For surface items, the id of the desk or storage piece it sits on. */
  onTopOf?: string;
  /** Footprint plus the working clearance in front of it (chair space, drawer pull). */
  clearance: Rect;
}

export interface SkippedSlot {
  category: CatalogCategory;
  reason: "budget" | "style" | "space" | "no_surface";
}

export interface RoomLayout {
  seed: number;
  style: Style | "Any";
  budget: number;
  widthInches: number;
  lengthInches: number;
  openings: Opening[];
  placed: PlacedItem[];
  total: number;
  remaining: number;
  skipped: SkippedSlot[];
  /** Areas kept clear: door swings and landings. Useful for drawing. */
  keepOut: Rect[];
  /** Inputs that were clamped or dropped, in plain words. */
  warnings: string[];
}

/* ───────────────────────────── Units ───────────────────────────── */

export const MIN_ROOM_FT = 6;
export const MAX_ROOM_FT = 40;

export const ftToIn = (ft: number) => Math.round(ft * 12);

/** 126 → `10′ 6″`. Used for drafting callouts. */
export function formatFeetInches(inches: number): string {
  const total = Math.max(0, Math.round(inches));
  const ft = Math.floor(total / 12);
  const inch = total % 12;
  return `${ft}′ ${inch}″`;
}

/* ───────────────────────────── Geometry ───────────────────────────── */

export const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

const inside = (r: Rect, W: number, L: number) =>
  r.x >= 0 && r.y >= 0 && r.x + r.w <= W && r.y + r.h <= L;

const center = (r: Rect) => ({ cx: r.x + r.w / 2, cy: r.y + r.h / 2 });

const dist = (a: Rect, b: Rect) => {
  const p = center(a);
  const q = center(b);
  return Math.hypot(p.cx - q.cx, p.cy - q.cy);
};

const ROTATION: Record<Wall, Rotation> = { north: 0, east: 90, south: 180, west: 270 };

const wallLength = (wall: Wall, W: number, L: number) =>
  wall === "north" || wall === "south" ? W : L;

/**
 * Maps a wall-local box to a room rect. `u` runs along the wall from its start
 * corner, `v` runs into the room from the wall, `along` and `deep` are the box's
 * size along and away from the wall.
 */
function wallRect(wall: Wall, u: number, v: number, along: number, deep: number, W: number, L: number): Rect {
  switch (wall) {
    case "north":
      return { x: u, y: v, w: along, h: deep };
    case "south":
      return { x: u, y: L - v - deep, w: along, h: deep };
    case "west":
      return { x: v, y: u, w: deep, h: along };
    case "east":
      return { x: W - v - deep, y: u, w: deep, h: along };
  }
}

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
  { category: "bed_sofa", weight: 0.25 },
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
  const clampFt = (ft: number, label: string) => {
    const safe = Number.isFinite(ft) ? ft : MIN_ROOM_FT;
    const c = Math.min(MAX_ROOM_FT, Math.max(MIN_ROOM_FT, safe));
    if (c !== ft) warnings.push(`${label} set to ${c} ft (allowed ${MIN_ROOM_FT}–${MAX_ROOM_FT} ft).`);
    return c;
  };
  const W = ftToIn(clampFt(spec.widthFt, "Width"));
  const L = ftToIn(clampFt(spec.lengthFt, "Length"));

  const openings: Opening[] = [];
  for (const o of spec.openings) {
    const len = wallLength(o.wall, W, L);
    const width = Math.min(Math.max(12, Math.round(o.widthInches)), len);
    const offset = Math.min(Math.max(0, Math.round(o.offsetInches)), len - width);
    if (width !== o.widthInches || offset !== o.offsetInches) {
      warnings.push(`A ${o.kind} on the ${o.wall} wall was moved to fit the wall.`);
    }
    openings.push({ ...o, widthInches: width, offsetInches: offset });
  }

  const budget = Math.max(0, Math.floor(Number.isFinite(spec.budget) ? spec.budget : 0));
  return { W, L, openings, budget, warnings };
}

function keepOutZones(openings: Opening[], W: number, L: number) {
  const doors: Rect[] = [];
  const windows: Rect[] = [];
  for (const o of openings) {
    if (o.kind === "door") {
      const depth = o.swing === "out" ? DOOR_LANDING : Math.max(o.widthInches, DOOR_LANDING);
      doors.push(wallRect(o.wall, o.offsetInches, 0, o.widthInches, Math.min(depth, wallLength(perp(o.wall), W, L)), W, L));
    } else {
      windows.push(wallRect(o.wall, o.offsetInches, 0, o.widthInches, WINDOW_ZONE, W, L));
    }
  }
  return { doors, windows };
}

const perp = (w: Wall): Wall => (w === "north" || w === "south" ? "east" : "north");

/* ───────────────────────────── Placement ───────────────────────────── */

interface Ctx {
  W: number;
  L: number;
  openings: Opening[];
  doors: Rect[];
  windows: Rect[];
  placed: PlacedItem[];
  rng: () => number;
  jitter: number;
  /** Surface space used on each host, as [start, end] intervals along the host. */
  shelves: Map<string, [number, number][]>;
  /** Wall-local position of each placed floor item, for surface packing. */
  local: Map<string, { wall: Wall; u: number; along: number; deep: number }>;
}

function bodies(ctx: Ctx) {
  return ctx.placed.filter((p) => p.item.mount !== "underlay" && p.item.mount !== "surface");
}

function fits(ctx: Ctx, item: CatalogItem, body: Rect, zone: Rect, ignore?: PlacedItem) {
  const { W, L } = ctx;
  if (!inside(body, W, L) || !inside(zone, W, L)) return false;
  if (ctx.doors.some((d) => intersects(d, body))) return false;
  // A desk's knee space is where the chair goes, so it must not sit in a door swing either.
  if (item.category === "desk" && ctx.doors.some((d) => intersects(d, zone))) return false;
  if (item.tall && ctx.windows.some((w) => intersects(w, body))) return false;
  for (const p of bodies(ctx)) {
    if (p === ignore) continue;
    if (intersects(p, body) || intersects(p.clearance, body) || intersects(p, zone)) return false;
  }
  return true;
}

/** Higher is better. Encodes the "good room" rules per category. */
function score(ctx: Ctx, item: CatalogItem, wall: Wall, u: number, body: Rect): number {
  const { W, L, openings, placed } = ctx;
  const len = wallLength(wall, W, L);
  const along = wall === "north" || wall === "south" ? body.w : body.h;
  const mid = u + along / 2;
  const onWall = openings.filter((o) => o.wall === wall);
  const windowsHere = onWall.filter((o) => o.kind === "window");
  const doorHere = onWall.some((o) => o.kind === "door");
  const corner = u === 0 || u + along === len ? 6 : 0;
  let s = ctx.rng() * ctx.jitter;

  const nearestWindow = () => {
    let best = Infinity;
    for (const o of openings) {
      if (o.kind !== "window") continue;
      const r = wallRect(o.wall, o.offsetInches, 0, o.widthInches, 1, W, L);
      best = Math.min(best, dist(r, body));
    }
    return best;
  };

  switch (item.category) {
    case "desk": {
      // Daylight first: under a window, else side-lit from a neighbouring wall.
      const under = windowsHere.find((o) => mid >= o.offsetInches && mid <= o.offsetInches + o.widthInches);
      if (under) s += 40 - Math.abs(mid - (under.offsetInches + under.widthInches / 2)) * 0.3;
      else if (Number.isFinite(nearestWindow())) s += 20 - nearestWindow() * 0.1;
      if (doorHere) s -= 10;
      s += corner * 0.5;
      break;
    }
    case "bed_sofa": {
      // Centred on a calm wall: no door, ideally no window.
      s += 30 - Math.abs(mid - len / 2) * 0.2;
      if (doorHere) s -= 25;
      if (windowsHere.length) s -= 8;
      const desk = placed.find((p) => p.item.category === "desk");
      if (desk) s += Math.min(dist(desk, body), 180) * 0.05;
      break;
    }
    case "storage": {
      s += corner * 2;
      if (doorHere) s -= 6;
      const desk = placed.find((p) => p.item.category === "desk");
      if (desk && item.widthInches < 24) s += 20 - dist(desk, body) * 0.15; // drawer pedestals live by the desk
      break;
    }
    case "lighting": {
      // Floor lamps go in a corner beside something to read on.
      s += corner * 3;
      const seat = placed.find((p) => p.item.category === "bed_sofa" || (p.item.category === "seating" && p.item.mount === "floor"));
      if (seat) s += 20 - dist(seat, body) * 0.15;
      break;
    }
    case "seating": {
      s += corner;
      const lamp = placed.find((p) => p.item.category === "lighting" && p.item.mount === "floor");
      if (lamp) s += 10 - dist(lamp, body) * 0.1;
      break;
    }
    case "tech_decor": {
      // Plants chase the light.
      const w = nearestWindow();
      s += Number.isFinite(w) ? 30 - w * 0.2 : corner;
      break;
    }
    case "rug":
      break;
  }
  return s;
}

function placeOnWall(ctx: Ctx, item: CatalogItem): PlacedItem | null {
  const { W, L } = ctx;
  const along = item.widthInches;
  const deep = item.depthInches;
  const front = FRONT_CLEARANCE[item.category];
  let best: { s: number; p: PlacedItem; wall: Wall; u: number } | null = null;

  for (const wall of WALLS) {
    const len = wallLength(wall, W, L);
    if (along > len) continue;
    const us = new Set<number>([0, len - along]);
    for (let u = 0; u <= len - along; u += 3) us.add(u);
    for (const u of us) {
      const body = wallRect(wall, u, 0, along, deep, W, L);
      const clearance = wallRect(wall, u, 0, along, deep + front, W, L);
      if (!fits(ctx, item, body, clearance)) continue;
      const s = score(ctx, item, wall, u, body);
      if (!best || s > best.s) {
        best = { s, wall, u, p: { item, ...body, rotation: ROTATION[wall], wall, clearance } };
      }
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
  if (!desk || !loc) return placeOnWall(ctx, item); // no desk: stand it against a wall
  const along = Math.min(item.widthInches, loc.along);
  const u = loc.u + (loc.along - along) / 2;
  const v = Math.max(0, loc.deep - TUCK);
  const body = wallRect(loc.wall, u, v, along, item.depthInches, ctx.W, ctx.L);
  if (!inside(body, ctx.W, ctx.L)) return null;
  // The chair lives inside the desk's own clearance, so only check other pieces.
  for (const p of bodies(ctx)) {
    if (p === desk) continue;
    if (intersects(p, body) || intersects(p.clearance, body)) return null;
  }
  if (ctx.doors.some((d) => intersects(d, body))) return null;
  return { item, ...body, rotation: desk.rotation, wall: loc.wall, clearance: body };
}

function placeOnSurface(ctx: Ctx, item: CatalogItem): PlacedItem | null {
  const hosts = ctx.placed
    .filter((p) => (p.item.category === "desk" || p.item.category === "storage") && ctx.local.has(p.item.id))
    .sort((a, b) => {
      const pref = (p: PlacedItem) =>
        (p.item.category === "storage") === prefersStorageTop(item) ? 0 : 1;
      return pref(a) - pref(b);
    });

  for (const host of hosts) {
    const loc = ctx.local.get(host.item.id);
    if (!loc || item.depthInches > loc.deep || item.widthInches + 2 > loc.along) continue;
    const used = ctx.shelves.get(host.item.id) ?? [];
    const w = item.widthInches;
    const centre = Math.round((loc.along - w) / 2);
    const tries = isScreen(item)
      ? [centre]
      : [1, loc.along - w - 1, ...Array.from({ length: Math.floor(loc.along / 2) }, (_, i) => 1 + i * 2)];
    for (const t of tries) {
      if (t < 0 || t + w > loc.along) continue;
      if (used.some(([a, b]) => t < b + 1 && t + w + 1 > a)) continue;
      used.push([t, t + w]);
      ctx.shelves.set(host.item.id, used);
      const body = wallRect(loc.wall, loc.u + t, 1, w, item.depthInches, ctx.W, ctx.L);
      return { item, ...body, rotation: host.rotation, wall: loc.wall, onTopOf: host.item.id, clearance: body };
    }
  }
  return null;
}

/** Rugs float: centred under the sofa or bed if there is one, else under the desk zone, else the room. */
function placeRug(ctx: Ctx, item: CatalogItem): PlacedItem | null {
  const { W, L } = ctx;
  const anchor =
    ctx.placed.find((p) => p.item.category === "bed_sofa") ??
    ctx.placed.find((p) => p.item.category === "desk");
  const target: Rect = anchor ? anchor.clearance : { x: 0, y: 0, w: W, h: L };
  const { cx, cy } = center(target);
  let best: { s: number; p: PlacedItem } | null = null;

  for (const turned of [false, true]) {
    const w = turned ? item.depthInches : item.widthInches;
    const h = turned ? item.widthInches : item.depthInches;
    if (w > W || h > L) continue;
    for (let x = 0; x <= W - w; x += 6) {
      for (let y = 0; y <= L - h; y += 6) {
        const r = { x, y, w, h };
        if (ctx.doors.some((d) => intersects(d, r))) continue; // a door must never catch on a rug
        const c = center(r);
        const s = -Math.hypot(c.cx - cx, c.cy - cy) + ctx.rng() * ctx.jitter;
        if (!best || s > best.s) best = { s, p: { item, ...r, rotation: turned ? 90 : 0, wall: null, clearance: r } };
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
  const { W, L, openings, budget, warnings } = normalise(spec);
  const { doors, windows } = keepOutZones(openings, W, L);
  const ctx: Ctx = {
    W,
    L,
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

  SLOTS.forEach((slot, idx) => {
    if (exact) {
      const wanted = exact.filter((i) => i.category === slot.category && !used.has(i.id));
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
      skipped.push({ category: slot.category, reason: wanted.every((i) => i.mount === "surface") ? "no_surface" : "space" });
      return;
    }
    const later = SLOTS.slice(idx + 1);
    const weightLeft = SLOTS.slice(idx).reduce((s, x) => s + x.weight, 0);
    // Hold back enough for the required slots still to come.
    const reserve = later
      .filter((s) => s.required && !ctx.placed.some((p) => p.item.category === s.category))
      .reduce((s, x) => s + (Number.isFinite(cheapest(x.category)) ? cheapest(x.category) : 0), 0);
    const spendable = Math.max(0, remaining - reserve);
    const target = (remaining * slot.weight) / weightLeft;

    const inCategory = styled.filter((i) => i.category === slot.category && !used.has(i.id));
    if (inCategory.length === 0) {
      skipped.push({ category: slot.category, reason: "style" });
      return;
    }
    const hasScreen = ctx.placed.some((p) => isScreen(p.item));
    const affordable = inCategory.filter((i) => i.price <= spendable && !(hasScreen && isScreen(i)));
    if (affordable.length === 0) {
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
    skipped.push({ category: slot.category, reason: failure });
  });

  const total = ctx.placed.reduce((s, p) => s + p.item.price, 0);
  return {
    seed,
    style: spec.style,
    budget,
    widthInches: W,
    lengthInches: L,
    openings,
    placed: ctx.placed,
    total,
    remaining: budget - total,
    skipped,
    keepOut: doors,
    warnings,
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
    options.keepItems && typeof previous === "object"
      ? previous.placed.map((p) => p.item.id)
      : spec.lockedIds;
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
      if (!a || !b || !intersects(a, b)) continue;
      // A task chair is meant to slide under its desk.
      const tucked =
        (a.item.mount === "tuck" && b.item.category === "desk") ||
        (b.item.mount === "tuck" && a.item.category === "desk");
      if (!tucked) hits.push([a.item.id, b.item.id]);
    }
  }
  return hits;
}

/** Comma-separated ids for `?room=` share links. */
export const layoutIds = (layout: RoomLayout) => layout.placed.map((p) => p.item.id).join(",");
