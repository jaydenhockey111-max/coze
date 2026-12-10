import { CATALOG_INDEX, STYLES, type Style } from "@/data/catalog";
import { OWNED_KEYS, type OwnedKey, type Vertex } from "@/lib/roomEngine";

/** A door or window: the wall it sits on and its distance from that wall's start corner. */
export interface DraftFixture {
  wall: string;
  offset: number;
}

/**
 * The working room, as saved under `talo.room.v1`.draft: walls, door and window,
 * budget cap, style, the pieces placed and which ones the visitor already owns.
 */
export interface RoomDraft {
  vertices: Vertex[];
  door: DraftFixture;
  win: DraftFixture;
  style: Style | "Any";
  budget: number;
  owned: OwnedKey[];
  advanced: boolean;
  seed: number;
  /** Exact catalog ids to place, or null to let the planner choose. */
  pinned: string[] | null;
}

const num = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

const fixture = (f: unknown): DraftFixture | null => {
  const o = f as Partial<DraftFixture> | null;
  return o && typeof o.wall === "string" && num(o.offset) ? { wall: o.wall, offset: o.offset } : null;
};

/** Reads a saved draft defensively; anything malformed returns null so the default room loads instead. */
export function parseDraft(raw: unknown): RoomDraft | null {
  const d = raw as Partial<Record<keyof RoomDraft, unknown>> | null;
  if (!d || typeof d !== "object") return null;
  if (!Array.isArray(d.vertices) || d.vertices.length < 3 || d.vertices.length > 32) return null;
  const vertices: Vertex[] = [];
  for (const v of d.vertices as Partial<Vertex>[]) {
    if (!v || typeof v.id !== "string" || !num(v.x) || !num(v.y)) return null;
    vertices.push({ id: v.id, x: v.x, y: v.y, ...(num(v.curveBulge) && v.curveBulge ? { curveBulge: v.curveBulge } : {}) });
  }
  const door = fixture(d.door);
  const win = fixture(d.win);
  if (!door || !win || !num(d.budget)) return null;
  const style = d.style === "Any" || STYLES.includes(d.style as Style) ? (d.style as Style | "Any") : "Any";
  const owned = Array.isArray(d.owned) ? OWNED_KEYS.filter((k) => (d.owned as unknown[]).includes(k)) : [];
  const pinned = Array.isArray(d.pinned) ? d.pinned.filter((id): id is string => typeof id === "string" && id in CATALOG_INDEX) : null;
  return {
    vertices,
    door,
    win,
    style,
    budget: d.budget,
    owned,
    advanced: d.advanced === true,
    seed: num(d.seed) ? d.seed : 0,
    pinned: pinned && pinned.length ? pinned : null,
  };
}
