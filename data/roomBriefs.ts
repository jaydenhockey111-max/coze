import { lookbookItemId, type Style } from "@/data/catalog";
import { SETUPS, setupTotal } from "@/data/setups";
import type { OwnedKey } from "@/lib/roomEngine";

/**
 * Each lookbook room's job in the Room Architect: the floor it was drawn for,
 * what the visitor already owns and the exact catalog pieces that echo the photo.
 * Ids here are catalog ids (never lookbook product ids), so they travel through
 * the same planner as share links and keep their provenance tags.
 */
export interface RoomBrief {
  /** The lookbook room this brief belongs to. */
  setupId: string;
  /** What the room is for, in a few words. */
  archetype: string;
  widthFt: number;
  lengthFt: number;
  /** Pieces the room assumes you already have. They take floor space at $0. */
  owned: OwnedKey[];
  /** Plain-English stand-in line for owned pieces, shown with the footprint. */
  ownedNote?: string;
  style: Style;
  /** What the room costs as shown on its spread, whole USD. Always the sum of `items`. */
  target: number;
  /** Plan ids of the exact products the spread lists, in the spread's order. */
  items: string[];
}

type BriefDraft = Omit<RoomBrief, "target" | "items">;

const DRAFTS: BriefDraft[] = [
  {
    setupId: "paper-room",
    archetype: "Bedroom with a writing desk",
    widthFt: 10,
    lengthFt: 12,
    owned: ["bed"],
    ownedNote: "Queen bed stand-in",
    style: "Kyoto Minimal",
  },
  {
    setupId: "filament-walnut",
    archetype: "Rental bedroom, night-shift desk",
    widthFt: 9,
    lengthFt: 11,
    owned: ["bed", "chair"],
    ownedNote: "Queen bed and desk chair stand-ins",
    style: "Warm Analog",
  },
  {
    setupId: "afterglow-rig",
    archetype: "Creator edit suite",
    widthFt: 12,
    lengthFt: 14,
    owned: ["bed", "chair"],
    ownedNote: "Daybed and desk chair stand-ins",
    style: "Midnight Studio",
  },
  {
    setupId: "long-living",
    archetype: "Loft studio with a sofa bed",
    widthFt: 14,
    lengthFt: 16,
    owned: ["desk"],
    ownedNote: "Desk stand-in",
    style: "Sunlit Botanical",
  },
  {
    setupId: "low-hours",
    archetype: "Bedroom with a desk corner",
    widthFt: 10,
    lengthFt: 12,
    owned: ["desk"],
    ownedNote: "Desk stand-in",
    style: "Midnight Studio",
  },
  {
    setupId: "greenhouse-table",
    archetype: "Sunroom corner, rented",
    widthFt: 10,
    lengthFt: 10,
    owned: ["bed"],
    ownedNote: "Queen bed stand-in",
    style: "Sunlit Botanical",
  },
];

/**
 * The pieces and the total come straight from the lookbook spread, so "Test this setup
 * on my budget" loads exactly what the card lists and prices.
 */
export const ROOM_BRIEFS: RoomBrief[] = DRAFTS.flatMap((draft) => {
  const setup = SETUPS.find((s) => s.id === draft.setupId);
  if (!setup) return [];
  return [{ ...draft, target: setupTotal(setup), items: setup.products.map((p) => lookbookItemId(p.id)) }];
});

export const briefFor = (setupId: string) => ROOM_BRIEFS.find((b) => b.setupId === setupId);
