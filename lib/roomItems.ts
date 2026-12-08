/**
 * One shape for everything My Room can hold: products pinned in the lookbook
 * photos and catalog pieces placed by the Room Architect.
 */

import { CATALOG_INDEX, type CatalogCategory, type CatalogItem } from "@/data/catalog";
import { PRODUCT_INDEX, photoUrl, shopLabel, type Category } from "@/data/setups";

export interface RoomItem {
  id: string;
  brand: string;
  name: string;
  price: number;
  href: string;
  /** Link text without the arrow, naming where `href` actually goes. */
  shopLabel: string;
  /** True when the link is a lookalike, not the exact piece in the photo. */
  similar?: boolean;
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
      shopLabel: `Shop at ${c.brand}`,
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
    shopLabel: shopLabel(product),
    ...(product.match === "similar" ? { similar: true } : {}),
    note: product.note,
    image: photoUrl(setup.photo, 480),
    source: setup.title,
    zone: lookbookZone(product.category, product.name),
  };
}

export const isRoomItemId = (id: string) => id in CATALOG_INDEX || id in PRODUCT_INDEX;

export const priceOf = (id: string) => resolveRoomItem(id)?.price ?? 0;
