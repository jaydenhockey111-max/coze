/**
 * Deterministic, login-free room links: the whole plan travels in `?plan=`.
 *
 * The payload is compact JSON (short keys, integers only) encoded as base64url,
 * so a link is plain ASCII and survives texts, DMs and bookmarks:
 *
 *   {"v":1,"s":[[0,0],[144,0],[144,174],[0,174]],"d":[2,18],"w":[0,50],
 *    "st":"any","b":1200,"o":["bed"],"l":"n","i":["desk-…","seating-…"],"e":0}
 *
 * - `s` corners in inches, clockwise; `[x,y,bulge]` when the wall that starts there is curved.
 * - `d` / `w` door and window as `[wall index, inches from that wall's start corner]`.
 * - `st` style slug, `b` budget cap, `o` pieces already owned, `l` lighting (`m`orning / `n`ight).
 * - `i` placed catalog ids in plan order, `e` the variation seed. The engine is deterministic, so
 *   footprint + ids + seed reproduce every piece's position, and therefore the same subtotal.
 *
 * Decoding never throws. Anything malformed, oversized or referencing an unknown id yields null,
 * and the caller falls back to the default room.
 */

import { CATALOG_INDEX, STYLES, type Style } from "@/data/catalog";
import { OWNED_KEYS, isValidShape, rectangleVertices, type OwnedKey, type Vertex } from "@/lib/roomEngine";

export const PLAN_PARAM = "plan";

export type PlanLighting = "morning" | "night";

export interface PlanFixture {
  /** Index of the wall in `vertices`. */
  segment: number;
  /** Inches from that wall's start corner. */
  offset: number;
}

export interface RoomPlan {
  vertices: Vertex[];
  door: PlanFixture;
  win: PlanFixture;
  style: Style | "Any";
  budget: number;
  owned: OwnedKey[];
  lighting: PlanLighting;
  /** Placed catalog ids, in plan order. */
  items: string[];
  seed: number;
}

const VERSION = 1;
const MAX_PARAM_LENGTH = 6000;
const MAX_COORD = 24 * 12;
const MAX_ITEMS = 40;
const MIN_BUDGET = 100;
const MAX_BUDGET = 50000;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/* ── base64url over UTF-8, using only built-ins available in browsers and Node ── */

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/* ── encode ── */

export function encodePlan(plan: RoomPlan): string {
  const payload = {
    v: VERSION,
    s: plan.vertices.map((p) => {
      const bulge = Math.round(p.curveBulge ?? 0);
      const xy = [Math.round(p.x), Math.round(p.y)];
      return bulge ? [...xy, bulge] : xy;
    }),
    d: [plan.door.segment, Math.round(plan.door.offset)],
    w: [plan.win.segment, Math.round(plan.win.offset)],
    st: plan.style === "Any" ? "any" : slug(plan.style),
    b: Math.round(plan.budget),
    o: plan.owned,
    l: plan.lighting === "night" ? "n" : "m",
    i: plan.items,
    e: plan.seed,
  };
  return toBase64Url(JSON.stringify(payload));
}

/** `origin + pathname + ?plan=…`, with no other query or hash, ready to paste anywhere. */
export function planUrl(plan: RoomPlan, location: Pick<Location, "origin" | "pathname"> = window.location): string {
  return `${location.origin}${location.pathname}?${PLAN_PARAM}=${encodePlan(plan)}`;
}

/* ── decode ── */

const isInt = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);

function decodeVertices(raw: unknown): Vertex[] | null {
  if (!Array.isArray(raw) || raw.length < 3 || raw.length > 32) return null;
  const out: Vertex[] = [];
  for (const [i, corner] of raw.entries()) {
    if (!Array.isArray(corner) || (corner.length !== 2 && corner.length !== 3)) return null;
    const [x, y, bulge] = corner as unknown[];
    if (!isInt(x) || !isInt(y) || x < 0 || y < 0 || x > MAX_COORD || y > MAX_COORD) return null;
    const v: Vertex = { id: `v${i}`, x, y };
    if (bulge !== undefined) {
      if (!isInt(bulge) || bulge === 0 || Math.abs(bulge) > MAX_COORD) return null;
      v.curveBulge = bulge;
    }
    out.push(v);
  }
  if (!isValidShape(out)) return null;
  // A plain rectangle keeps the preset's corner ids (nw, ne, se, sw), as the drafting sheet expects.
  const [a, b, c, d] = out;
  if (out.length === 4 && !out.some((v) => v.curveBulge) && a && b && c && d) {
    const W = b.x;
    const L = c.y;
    if (a.x === 0 && a.y === 0 && b.y === 0 && c.x === W && d.x === 0 && d.y === L) return rectangleVertices(W, L);
  }
  return out;
}

function decodeFixture(raw: unknown, walls: number): PlanFixture | null {
  if (!Array.isArray(raw) || raw.length !== 2) return null;
  const [segment, offset] = raw as unknown[];
  if (!isInt(segment) || !isInt(offset) || segment < 0 || segment >= walls || offset < 0 || offset > MAX_COORD * 2) return null;
  return { segment, offset };
}

/** Parses a `plan` param value. Returns null for anything that is not a complete, known-good plan. */
export function decodePlan(value: string | null | undefined): RoomPlan | null {
  if (!value || value.length > MAX_PARAM_LENGTH) return null;
  try {
    const json = fromBase64Url(value);
    if (!json) return null;
    const raw: unknown = JSON.parse(json);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const p = raw as Record<string, unknown>;
    if (p.v !== VERSION) return null;

    const vertices = decodeVertices(p.s);
    if (!vertices) return null;
    const door = decodeFixture(p.d, vertices.length);
    const win = decodeFixture(p.w, vertices.length);
    if (!door || !win) return null;

    let style: Style | "Any";
    if (p.st === "any") style = "Any";
    else {
      const found = STYLES.find((s) => slug(s) === p.st);
      if (!found) return null;
      style = found;
    }

    if (!isInt(p.b) || p.b < MIN_BUDGET || p.b > MAX_BUDGET) return null;
    if (!isInt(p.e) || p.e < 0 || p.e > 0xffffffff) return null;
    if (p.l !== "m" && p.l !== "n") return null;

    if (!Array.isArray(p.o) || p.o.length > OWNED_KEYS.length) return null;
    const owned: OwnedKey[] = [];
    for (const k of p.o) {
      if (typeof k !== "string" || !(OWNED_KEYS as readonly string[]).includes(k)) return null;
      if (!owned.includes(k as OwnedKey)) owned.push(k as OwnedKey);
    }

    if (!Array.isArray(p.i) || p.i.length > MAX_ITEMS) return null;
    const items: string[] = [];
    for (const id of p.i) {
      if (typeof id !== "string" || !Object.prototype.hasOwnProperty.call(CATALOG_INDEX, id)) return null;
      if (!items.includes(id)) items.push(id);
    }

    return {
      vertices,
      door,
      win,
      style,
      budget: p.b,
      owned,
      lighting: p.l === "n" ? "night" : "morning",
      items,
      seed: p.e,
    };
  } catch {
    return null;
  }
}

/** Reads `?plan=` from a search string. Null when absent or invalid. */
export function readPlanFromSearch(search: string): RoomPlan | null {
  return decodePlan(new URLSearchParams(search).get(PLAN_PARAM));
}

export function hasPlanParam(search: string): boolean {
  return new URLSearchParams(search).has(PLAN_PARAM);
}
