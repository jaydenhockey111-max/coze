/**
 * One shape for everything My Room can hold: products pinned in the lookbook
 * photos and catalog pieces placed by the Room Architect.
 */

import { CATALOG_INDEX, ESTIMATE_PROVENANCE, type CatalogCategory, type CatalogItem, type MountRequirement, type Retail } from "@/data/catalog";
import { PRODUCT_INDEX, photoUrl, type Category } from "@/data/setups";

export interface RoomItem {
  id: string;
  brand: string;
  name: string;
  price: number;
  href: string;
  retail: Retail;
  note: string;
  /** A 4:5 photo for the moodboard. */
  image: string;
  /** Where the piece came from, in words: a lookbook room or the architect. */
  source: string;
  /** The room zone it fills, for the completion badges. */
  zone: CatalogCategory;
  /** Set for architect pieces, so the budget optimizer can swap them. */
  catalog?: CatalogItem;
}

export const ZONE_LABEL: Record<CatalogCategory, string> = {
  desk: "Desk",
  seating: "Seating",
  bed_sofa: "Bed or sofa",
  lighting: "Lighting",
  rug: "Rug",
  storage: "Storage",
  tech_decor: "Tech and decor",
};

export const ZONES = Object.keys(ZONE_LABEL) as CatalogCategory[];

function lookbookZone(category: Category, name: string): CatalogCategory {
  switch (category) {
    case "Lighting":
      return "lighting";
    case "Seating":
      return "seating";
    case "Textiles":
      return /rug|runner|mat/i.test(name) ? "rug" : "tech_decor";
    case "Furniture":
      if (/bed|sofa|daybed/i.test(name)) return "bed_sofa";
      if (/desk(?! pad)|trestle|writing table/i.test(name)) return "desk";
      if (/pad/i.test(name)) return "tech_decor";
      return "storage";
    default:
      return "tech_decor";
  }
}

export const catalogPhoto = (item: CatalogItem, w = 480) =>
  item.imageUrl.replace("w=800&h=800", `w=${w}&h=${Math.round(w * 1.25)}`);

export function resolveRoomItem(id: string): RoomItem | null {
  const c = CATALOG_INDEX[id];
  if (c) {
    return {
      id,
      brand: c.brand,
      name: c.name,
      price: c.price,
      href: c.affiliateUrl,
      retail: c.retail,
      note: c.materialNote,
      image: catalogPhoto(c),
      source: "Room Architect",
      zone: c.category,
      catalog: c,
    };
  }
  const entry = PRODUCT_INDEX[id];
  if (!entry) return null;
  const { product, setup } = entry;
  return {
    id,
    brand: product.brand,
    name: product.name,
    price: product.price,
    href: product.href,
    retail: product.retail ?? { provenance: ESTIMATE_PROVENANCE },
    note: product.note,
    image: photoUrl(setup.photo, 480),
    source: setup.title,
    zone: lookbookZone(product.category, product.name),
  };
}

export const isRoomItemId = (id: string) => id in CATALOG_INDEX || id in PRODUCT_INDEX;

export const priceOf = (id: string) => resolveRoomItem(id)?.price ?? 0;

/* ───────────────────────────── Mount badges ───────────────────────────── */

export type MountBadge = MountRequirement;

/** Desk lights that grip a desk edge or a monitor top. */
const CLAMPS = /screenbar|key-light/;

/**
 * How a piece goes into a room, in one word a renter can act on:
 * rugs and mats need nothing fixed down, desk lights clamp on, and everything else
 * stands on its own feet.
 */
export function mountBadge(item: CatalogItem): MountBadge {
  if (item.retail.provenance !== ESTIMATE_PROVENANCE) return item.retail.mountRequirement;
  if (item.mount === "underlay") return "No-Drill";
  if (item.mount === "surface" && CLAMPS.test(item.id)) return "Clamp";
  return "Freestanding";
}

/** Width × depth, plus retailer-stated height for a verified listing. */
export function dimensionsOf({ widthInches, depthInches, retail }: CatalogItem) {
  const footprint = `${widthInches}″ × ${depthInches}″`;
  if (retail.provenance === ESTIMATE_PROVENANCE) return footprint;
  const height = typeof retail.heightInches === "number" ? retail.heightInches : retail.heightInches.join("–");
  return `${footprint} × ${height}″`;
}
