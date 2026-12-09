import { rectangleVertices, generateRoom, DOOR_WIDTH, WINDOW_WIDTH, type OwnedKey, type RoomLayout } from "@/lib/roomEngine";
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
