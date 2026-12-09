import type { Style } from "@/data/catalog";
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
  /** The budget this room is built for, whole USD. */
  target: number;
  /** Catalog ids to place exactly. */
  items: string[];
}

export const ROOM_BRIEFS: RoomBrief[] = [
  {
    setupId: "paper-room",
    archetype: "Bedroom with a writing desk",
    widthFt: 10,
    lengthFt: 12,
    owned: [],
    style: "Kyoto Minimal",
    target: 1800,
    items: [
      "desk-ikea-lisabo",
      "seating-hay-aac22",
      "bed_sofa-ikea-utaker",
      "storage-muji-oak-stacking-shelf",
      "rug-ikea-lohals",
      "lighting-vitra-akari-1a",
      "tech_decor-thesill-snake-plant",
    ],
  },
  {
    setupId: "filament-walnut",
    archetype: "Rental bedroom, night-shift desk",
    widthFt: 9,
    lengthFt: 10,
    owned: ["bed"],
    ownedNote: "Queen bed stand-in",
    style: "Warm Analog",
    target: 600,
    items: [
      "desk-walkeredison-juno",
      "seating-ikea-ekedalen",
      "lighting-anglepoise-type75",
      "tech_decor-thesill-snake-plant",
    ],
  },
  {
    setupId: "afterglow-rig",
    archetype: "Creator edit suite",
    widthFt: 12,
    lengthFt: 14,
    owned: [],
    style: "Midnight Studio",
    target: 4000,
    items: [
      "desk-uplift-v2-black",
      "seating-steelcase-leap-v2",
      "bed_sofa-novogratz-brittany",
      "lighting-benq-screenbar-halo",
      "tech_decor-lg-27-ultrafine-4k",
      "storage-ikea-bror",
      "rug-ruggable-shag-charcoal",
    ],
  },
  {
    setupId: "long-living",
    archetype: "Loft studio with a sofa bed",
    widthFt: 14,
    lengthFt: 16,
    owned: [],
    style: "Sunlit Botanical",
    target: 3500,
    items: [
      "desk-fully-jarvis-bamboo",
      "seating-branch-ergonomic",
      "bed_sofa-castlery-dawson",
      "storage-ikea-ivar-2-section",
      "rug-nuloom-rigo-jute",
      "tech_decor-thesill-fiddle-leaf-fig",
      "tech_decor-bloomscape-monstera",
    ],
  },
  {
    setupId: "low-hours",
    archetype: "Bedroom with a desk corner",
    widthFt: 9,
    lengthFt: 10,
    owned: ["bed"],
    ownedNote: "Queen bed stand-in",
    style: "Midnight Studio",
    target: 1200,
    items: [
      "desk-vasagle-industrial-writing",
      "seating-ikea-markus",
      "lighting-benq-screenbar-halo",
      "storage-ikea-alex-drawers",
      "rug-ruggable-shag-charcoal",
    ],
  },
  {
    setupId: "greenhouse-table",
    archetype: "Sunroom corner, rented",
    widthFt: 8,
    lengthFt: 10,
    owned: ["bed"],
    ownedNote: "Queen bed stand-in",
    style: "Sunlit Botanical",
    target: 600,
    items: [
      "desk-ikea-lisabo",
      "seating-ikea-ekedalen",
      "lighting-ikea-vidja",
      "tech_decor-thesill-snake-plant",
      "tech_decor-bloomscape-monstera",
    ],
  },
];

export const briefFor = (setupId: string) => ROOM_BRIEFS.find((b) => b.setupId === setupId);
