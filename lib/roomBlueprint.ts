/**
 * Shareable Room Architect blueprints, as URL query parameters.
 *
 * Plain rectangles keep the original short form, so every link sent before
 * polygon rooms existed still opens exactly as it did:
 *
 *   ?w=12&l=14.5&door=south-18&win=north-50&style=warm-analog&b=1800&items=a,b,c&v=7
 *
 * `w`/`l` are feet, `door`/`win` are `{wall}-{inches from the wall's start corner}`
 * with the old convention: north and south walls measured from the west corner,
 * east and west walls from the north corner.
 *
 * Any other floorplan travels as `shape`, its corners in inches, clockwise:
 *
 *   ?shape=0.0_216.0_216.108_120.108_120.216_0.216&door=4-30&win=0-84&…
 *
 * Each corner is `x.y`, or `x.y.bulge` when the wall that starts there is
 * curved (bulge in inches, negative bows inward). With `shape`, `door`/`win`
 * are `{wall index}-{inches from that wall's start corner}`.
 *
 * `style` is a slug (or `any`), `b` the budget ceiling, `items` the placed
 * catalog ids and `v` the variation seed (left out for the editor's pick).
 */

import { CATALOG_INDEX, STYLES, type Style } from "@/data/catalog";
import { DOOR_WIDTH, OWNED_KEYS, WINDOW_WIDTH, isValidShape, rectangleVertices, type OwnedKey, type Vertex } from "@/lib/roomEngine";

export interface BlueprintFixture {
  /** Index of the wall in `vertices`. */
  segment: number;
  /** Inches from that wall's start corner. */
  offset: number;
}

export interface Blueprint {
  vertices: Vertex[];
  door: BlueprintFixture;
  win: BlueprintFixture;
  style: Style | "Any";
  budget: number;
  items: string[];
  seed: number;
  /** Essentials already owned, such as `bed`. */
  owned: OwnedKey[];
}

export const BLUEPRINT_KEYS = ["w", "l", "shape", "door", "win", "style", "b", "items", "v", "own"] as const;

/** The drafting sheet's limits for legacy rectangle links, feet. */
const RECT_MIN_FT = 6;
const RECT_MAX_FT = 24;
const SHAPE_MAX_IN = RECT_MAX_FT * 12;

type LegacyWall = "north" | "east" | "south" | "west";
const LEGACY_WALLS: readonly LegacyWall[] = ["north", "east", "south", "west"];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-");

export function styleSlug(style: Style | "Any") {
  return slug(style);
}

function parseStyle(v: string | null): Style | "Any" | null {
  if (!v) return null;
  if (v === "any") return "Any";
  return STYLES.find((s) => slug(s) === v) ?? null;
}

const num = (v: string | null) => {
  if (v === null || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const snapFt = (ft: number) => Math.min(RECT_MAX_FT, Math.max(RECT_MIN_FT, Math.round(ft * 2) / 2));

/**
 * The rectangle form only fits floorplans that are exactly the Rectangle
 * preset's shape: four straight walls, corners clockwise from the origin.
 */
function asRectangle(v: readonly Vertex[]): { W: number; L: number } | null {
  if (v.length !== 4 || v.some((p) => p.curveBulge)) return null;
  const [a, b, c, d] = v as [Vertex, Vertex, Vertex, Vertex];
  const W = b.x;
  const L = c.y;
  if (a.x !== 0 || a.y !== 0 || b.y !== 0 || c.x !== W || d.x !== 0 || d.y !== L) return null;
  if (W % 6 || L % 6 || W < RECT_MIN_FT * 12 || L < RECT_MIN_FT * 12 || W > SHAPE_MAX_IN || L > SHAPE_MAX_IN) return null;
  return { W, L };
}

/**
 * Converts between a clockwise wall index and the old compass form. The south
 * and west walls run backwards in the polygon, so their offsets flip.
 */
function toLegacy(f: BlueprintFixture, width: number, W: number, L: number): string {
  const wall = LEGACY_WALLS[f.segment] ?? "north";
  const len = wall === "north" || wall === "south" ? W : L;
  const off = Math.round(f.offset);
  const legacy = wall === "south" || wall === "west" ? Math.max(0, len - width - off) : off;
  return `${wall}-${legacy}`;
}

function fromLegacy(v: string | null, width: number, W: number, L: number): BlueprintFixture | null {
  const m = v?.match(/^(north|east|south|west)-(\d{1,4})$/);
  if (!m) return null;
  const wall = m[1] as LegacyWall;
  const len = wall === "north" || wall === "south" ? W : L;
  const w = Math.min(width, len);
  const off = Math.min(Math.max(0, Number(m[2])), len - w);
  return {
    segment: LEGACY_WALLS.indexOf(wall),
    offset: wall === "south" || wall === "west" ? len - w - off : off,
  };
}

function encodeShape(v: readonly Vertex[]): string {
  return v
    .map((p) => {
      const b = Math.round(p.curveBulge ?? 0);
      return `${Math.round(p.x)}.${Math.round(p.y)}${b ? `.${b}` : ""}`;
    })
    .join("_");
}

function decodeShape(s: string | null): Vertex[] | null {
  if (!s) return null;
  const parts = s.split("_");
  if (parts.length < 3 || parts.length > 32) return null;
  const out: Vertex[] = [];
  for (const [i, part] of parts.entries()) {
    const m = part.match(/^(\d{1,3})\.(\d{1,3})(?:\.(-?\d{1,3}))?$/);
    if (!m) return null;
    const x = Number(m[1]);
    const y = Number(m[2]);
    if (x > SHAPE_MAX_IN || y > SHAPE_MAX_IN) return null;
    const v: Vertex = { id: `v${i}`, x, y };
    const b = m[3] ? Number(m[3]) : 0;
    if (b) v.curveBulge = b;
    out.push(v);
  }
  return isValidShape(out) ? out : null;
}

function parseIndexed(v: string | null, walls: number): BlueprintFixture | null {
  const m = v?.match(/^(\d{1,2})-(\d{1,4})$/);
  if (!m) return null;
  const segment = Number(m[1]);
  if (segment >= walls) return null;
  return { segment, offset: Number(m[2]) };
}

export function encodeBlueprint(b: Blueprint): URLSearchParams {
  const p = new URLSearchParams();
  const rect = asRectangle(b.vertices);
  if (rect) {
    p.set("w", String(rect.W / 12));
    p.set("l", String(rect.L / 12));
    p.set("door", toLegacy(b.door, DOOR_WIDTH, rect.W, rect.L));
    p.set("win", toLegacy(b.win, WINDOW_WIDTH, rect.W, rect.L));
  } else {
    p.set("shape", encodeShape(b.vertices));
    p.set("door", `${b.door.segment}-${Math.round(b.door.offset)}`);
    p.set("win", `${b.win.segment}-${Math.round(b.win.offset)}`);
  }
  p.set("style", styleSlug(b.style));
  p.set("b", String(b.budget));
  if (b.items.length) p.set("items", b.items.join(","));
  if (b.seed) p.set("v", String(b.seed));
  if (b.owned.length) p.set("own", b.owned.join(","));
  return p;
}

/** Reads whatever blueprint fields a URL carries. Unknown or broken values are dropped. */
export function decodeBlueprint(search: string): Partial<Blueprint> | null {
  const p = new URLSearchParams(search);
  if (!BLUEPRINT_KEYS.some((k) => p.has(k))) return null;
  const out: Partial<Blueprint> = {};

  const shape = decodeShape(p.get("shape"));
  if (shape) {
    out.vertices = shape;
    const door = parseIndexed(p.get("door"), shape.length);
    const win = parseIndexed(p.get("win"), shape.length);
    if (door) out.door = door;
    if (win) out.win = win;
  } else if (!p.has("shape") || p.has("w") || p.has("l")) {
    // A rectangle link (every link sent before polygon rooms), or a broken shape with a fallback size.
    const w = num(p.get("w"));
    const l = num(p.get("l"));
    const W = Math.round(snapFt(w ?? 12) * 12);
    const L = Math.round(snapFt(l ?? 14.5) * 12);
    if (w !== null || l !== null) out.vertices = rectangleVertices(W, L);
    const door = fromLegacy(p.get("door"), DOOR_WIDTH, W, L);
    const win = fromLegacy(p.get("win"), WINDOW_WIDTH, W, L);
    if (door) {
      out.door = door;
      out.vertices ??= rectangleVertices(W, L);
    }
    if (win) {
      out.win = win;
      out.vertices ??= rectangleVertices(W, L);
    }
  }

  const style = parseStyle(p.get("style"));
  if (style) out.style = style;
  const b = num(p.get("b"));
  if (b !== null && b > 0) out.budget = Math.round(b);
  const items = (p.get("items") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((id, i, all) => id in CATALOG_INDEX && all.indexOf(id) === i);
  if (items.length) out.items = items;
  const v = num(p.get("v"));
  if (v !== null && v > 0) out.seed = Math.floor(v) >>> 0;
  const own = (p.get("own") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((k, i, all): k is OwnedKey => (OWNED_KEYS as readonly string[]).includes(k) && all.indexOf(k) === i);
  if (own.length) out.owned = own;
  return out;
}
