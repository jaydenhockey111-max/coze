import type { Style } from "@/data/catalog";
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
  /** A new budget cap. Leave out to test against whatever cap the visitor has set. */
  budget?: number;
}

export function loadPlan(detail: LoadPlanDetail) {
  window.dispatchEvent(new CustomEvent<LoadPlanDetail>(LOAD_PLAN_EVENT, { detail }));
}
