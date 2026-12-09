import type { Style } from "@/data/catalog";
import type { OwnedKey } from "@/lib/roomEngine";

/**
 * Practical scenarios for "Today's Fit Check". One shows per day, picked by the
 * date alone (no server, no AI), and "Another check" steps through the rest.
 * Every scenario is verified to produce a fitting plan, so loading one never lands on a warning.
 */
export interface FitCheck {
  id: string;
  /** What the check asks, in one sentence without the lead-in. */
  prompt: string;
  widthFt: number;
  lengthFt: number;
  budget: number;
  owned: OwnedKey[];
  style: Style | "Any";
}

export const FIT_CHECKS: FitCheck[] = [
  {
    id: "queen-bedroom",
    prompt: "Furnish a 10×12 bedroom under $1,200 while keeping your existing Queen bed",
    widthFt: 10,
    lengthFt: 12,
    budget: 1200,
    owned: ["bed"],
    style: "Soft Nordic",
  },
  {
    id: "small-bedroom",
    prompt: "Fit a bed, desk and chair into a 9×10 bedroom under $1,200",
    widthFt: 9,
    lengthFt: 10,
    budget: 1200,
    owned: [],
    style: "Any",
  },
  {
    id: "rental-corner",
    prompt: "Keep your own bed and add a desk corner to a 9×10 rental room for under $600",
    widthFt: 9,
    lengthFt: 10,
    budget: 600,
    owned: ["bed"],
    style: "Warm Analog",
  },
  {
    id: "creator-room",
    prompt: "Set up a creator desk and bed in a 10×11 spare room under $1,800",
    widthFt: 10,
    lengthFt: 11,
    budget: 1800,
    owned: [],
    style: "Midnight Studio",
  },
  {
    id: "own-desk",
    prompt: "Keep your desk and chair, and find a bed for an 11×12 room under $800",
    widthFt: 11,
    lengthFt: 12,
    budget: 800,
    owned: ["desk", "chair"],
    style: "Kyoto Minimal",
  },
  {
    id: "studio",
    prompt: "Furnish a 12×12 studio in a sunlit botanical look under $1,500",
    widthFt: 12,
    lengthFt: 12,
    budget: 1500,
    owned: [],
    style: "Sunlit Botanical",
  },
  {
    id: "desk-only",
    prompt: "Keep your bed and chair, and add a desk to an 8×10 room under $300",
    widthFt: 8,
    lengthFt: 10,
    budget: 300,
    owned: ["bed", "chair"],
    style: "Soft Nordic",
  },
];

/** Whole days since 1 Jan 1970 in the visitor's own calendar, so the check changes at their midnight. */
export function dayNumber(now: Date = new Date()) {
  return Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
}

export const checkForDay = (day: number) => FIT_CHECKS[((day % FIT_CHECKS.length) + FIT_CHECKS.length) % FIT_CHECKS.length]!;
