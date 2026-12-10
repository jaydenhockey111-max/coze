import type { Style } from "@/data/catalog";
import type { RoomBrief } from "@/data/roomBriefs";
import type { OwnedKey } from "@/lib/roomEngine";

/** Fired by lookbook rooms and the Fit Check; the Room Architect listens and loads the plan. */
export const LOAD_PLAN_EVENT = "talo:load-plan";

export interface LoadPlanDetail {
  /** Where the plan came from, shown above the plan: a room title or "Today's Fit Check". */
  label: string;
  widthFt: number;
  lengthFt: number;
  style: Style | "Any";
  owned: OwnedKey[];
  /** Exact catalog ids to place. Leave out to let the planner choose. */
  items?: string[];
  /** What `items` cost together, whole USD. A lookbook room sets it to the total its spread shows. */
  expectedTotal?: number;
  /** Keep the visitor's own walls, door and window, and only change what stands in the room. */
  keepRoom?: boolean;
  /** A new budget cap. Leave out to test against whatever cap the visitor has set. */
  budget?: number;
}

export function loadPlan(detail: LoadPlanDetail) {
  window.dispatchEvent(new CustomEvent<LoadPlanDetail>(LOAD_PLAN_EVENT, { detail }));
}

/** Loads a lookbook room's own pieces, so the plan carries the same list and total as its spread card. */
export function loadRoomBrief(label: string, brief: RoomBrief, opts: { keepRoom?: boolean } = {}) {
  loadPlan({
    keepRoom: opts.keepRoom,
    label,
    widthFt: brief.widthFt,
    lengthFt: brief.lengthFt,
    style: brief.style,
    owned: brief.owned,
    items: brief.items,
    expectedTotal: brief.target,
  });
}
