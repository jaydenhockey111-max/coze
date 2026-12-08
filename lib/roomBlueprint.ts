/**
 * Shareable Room Architect blueprints, as URL query parameters:
 *
 *   ?w=12&l=14.5&door=south-18&win=north-50&style=warm-analog&b=1800&items=a,b,c&v=7
 *
 * `w`/`l` are feet, `door`/`win` are `{wall}-{inches from the wall's start corner}`,
 * `style` is a slug (or `any`), `b` the budget ceiling, `items` the placed
 * catalog ids and `v` the variation seed (left out for the editor's pick).
 */

import { CATALOG_INDEX, STYLES, type Style } from "@/data/catalog";
import type { Wall } from "@/lib/roomEngine";

export interface Blueprint {
  widthFt: number;
  lengthFt: number;
  door: { wall: Wall; offset: number };
  win: { wall: Wall; offset: number };
  style: Style | "Any";
  budget: number;
  items: string[];
  seed: number;
}

export const BLUEPRINT_KEYS = ["w", "l", "door", "win", "style", "b", "items", "v"] as const;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-");

export function styleSlug(style: Style | "Any") {
  return slug(style);
}

function parseStyle(v: string | null): Style | "Any" | null {
  if (!v) return null;
  if (v === "any") return "Any";
  return STYLES.find((s) => slug(s) === v) ?? null;
}

function parseFixture(v: string | null): { wall: Wall; offset: number } | null {
  const m = v?.match(/^(north|east|south|west)-(\d{1,4})$/);
  if (!m) return null;
  return { wall: m[1] as Wall, offset: Number(m[2]) };
}

const num = (v: string | null) => {
  if (v === null || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function encodeBlueprint(b: Blueprint): URLSearchParams {
  const p = new URLSearchParams();
  p.set("w", String(b.widthFt));
  p.set("l", String(b.lengthFt));
  p.set("door", `${b.door.wall}-${Math.round(b.door.offset)}`);
  p.set("win", `${b.win.wall}-${Math.round(b.win.offset)}`);
  p.set("style", styleSlug(b.style));
  p.set("b", String(b.budget));
  if (b.items.length) p.set("items", b.items.join(","));
  if (b.seed) p.set("v", String(b.seed));
  return p;
}

/** Reads whatever blueprint fields a URL carries. Unknown or broken values are dropped. */
export function decodeBlueprint(search: string): Partial<Blueprint> | null {
  const p = new URLSearchParams(search);
  if (!BLUEPRINT_KEYS.some((k) => p.has(k))) return null;
  const out: Partial<Blueprint> = {};
  const w = num(p.get("w"));
  const l = num(p.get("l"));
  if (w !== null) out.widthFt = w;
  if (l !== null) out.lengthFt = l;
  const door = parseFixture(p.get("door"));
  const win = parseFixture(p.get("win"));
  if (door) out.door = door;
  if (win) out.win = win;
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
  return out;
}
