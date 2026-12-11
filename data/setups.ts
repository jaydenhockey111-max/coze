import type { Retail } from "./catalog";

export const MOODS = [
  "Kyoto Minimal",
  "Warm Analog",
  "Midnight Studio",
  "Sunlit Botanical",
] as const;

export const BUDGETS = ["Under $600", "$600–$1,800", "Dream Setup $2k+"] as const;

export type Mood = (typeof MOODS)[number];
export type Budget = (typeof BUDGETS)[number];

export type Category =
  | "Lighting"
  | "Furniture"
  | "Seating"
  | "Textiles"
  | "Objects"
  | "Plants"
  | "Tech"
  | "Wall";

export interface Product {
  /** Globally unique — `${setupId}-${slug}`. Used in share links. */
  id: string;
  brand: string;
  name: string;
  /** USD, whole dollars. */
  price: number;
  category: Category;
  /** One sentence, design-magazine voice, about material and feel. */
  note: string;
  /** Outbound shop link. Defaults to an Amazon search by brand and product name. */
  href: string;
  /**
   * Link text without the arrow, when the link goes somewhere other than an
   * Amazon search. Falls back to "Search Amazon".
   */
  shopLabel?: string;
  /**
   * "similar" when the link is a verified lookalike, not a confirmed match
   * for the exact model and finish in the photo. The UI labels it "Similar pick".
   */
  match?: "similar";
  /** Where the price comes from, shown under it when it is not exact. */
  priceNote?: string;
  /** Verified retail listing. Omitted products are a "Similar Style Estimate". */
  retail?: Retail;
  /** Percentage coordinates in the 4:5 crop, when the photo has a visible match. */
  pin?: { x: number; y: number };
}

export interface Setup {
  id: string;
  title: string;
  /** Short location / owner line shown under the title. */
  dateline: string;
  mood: Mood;
  budget: Budget;
  /** Unsplash photo id (the part after `photo-`). */
  photo: string;
  photoCredit: string;
  /** Two-sentence editorial standfirst. */
  story: string;
  products: Product[];
}

/** Outbound Amazon search by brand and product name. */
const shopUrl = (brand: string, name: string) =>
  `https://www.amazon.com/s?${new URLSearchParams({ k: `${brand} ${name}` })}`;

/** Builds an Unsplash URL cropped to 4:5 so pin coordinates always line up. */
export function photoUrl(photo: string, width: number) {
  return `https://images.unsplash.com/photo-${photo}?w=${width}&h=${Math.round(
    width * 1.25,
  )}&fit=crop&crop=entropy&q=72&auto=format`;
}

function p(
  setupId: string,
  slug: string,
  { x, y, href, ...details }: Omit<Product, "id" | "href" | "pin"> & { href?: string } &
    ({ x: number; y: number } | { x?: never; y?: never }),
): Product {
  const id = `${setupId}-${slug}`;
  return {
    ...details,
    id,
    href: href ?? shopUrl(details.brand, details.name),
    pin: x === undefined ? undefined : { x, y },
  };
}

/** Link text for a product, without the trailing arrow. */
export const shopLabel = (product: Pick<Product, "shopLabel">) =>
  product.shopLabel ?? "Search Amazon";

export const SETUPS: Setup[] = [
  {
    id: "paper-room",
    title: "The Paper Room",
    dateline: "A writing desk in a converted Nishijin townhouse",
    mood: "Kyoto Minimal",
    budget: "$600–$1,800",
    photo: "1611269154421-4e27233ac5c7",
    photoCredit: "Unsplash",
    story:
      "Morning light does the decorating here: one lamp, one stem, one chair that asks you to sit up straight. Everything on the desk earns its place or leaves by noon.",
    products: [
      p("paper-room", "aj-lamp", {
        brand: "Anglepoise",
        name: "Type 75 Mini Desk Lamp",
        price: 370,
        category: "Lighting",
        note: "Kenneth Grange's sprung steel arms and tilted cone shade, a close cousin of the lamp on this desk rather than the exact piece.",
        // Verified 2026-12-08 on the live DWR page: "Type 75 Mini Desk Lamp", Anglepoise,
        // Sir Kenneth Grange, $370.00, item no. 100106256. The photo's exact model and
        // finish can't be confirmed, so this is labelled a similar pick.
        href: "https://www.dwr.com/lighting-table-lamps/type-75-mini-desk-lamp/2196971.html",
        shopLabel: "Similar pick at Design Within Reach",
        match: "similar",
        priceNote: "Design Within Reach price, checked Dec 8, 2026. Finish not matched to the photo.",
        retail: {
          provenance: "Curated Match",
          retailer: "Design Within Reach",
          heightInches: 19.75,
          mountRequirement: "Freestanding",
        },
        x: 67,
        y: 40,
      }),
      p("paper-room", "bud-vase", {
        brand: "Kinto",
        name: "Loop Stoneware Bud Vase",
        price: 38,
        category: "Objects",
        note: "Unglazed clay in a burnt-umber finish that reads almost like lacquered wood beside a single dried stem.",
        x: 26,
        y: 50,
      }),
      p("paper-room", "trestle-desk", {
        brand: "Hem",
        name: "Trestle Writing Desk, Oiled Oak",
        price: 649,
        category: "Furniture",
        note: "Splayed solid-oak legs and a hand-oiled top give the desk the posture of a carpenter's bench, softened for paper and ink.",
        x: 18,
        y: 68,
      }),
      p("paper-room", "bentwood-chair", {
        brand: "Muuto",
        name: "Visu Chair, Walnut Shell",
        price: 425,
        category: "Seating",
        note: "A steamed walnut veneer shell floats on a thin black steel frame, warm where you touch it and nearly invisible everywhere else.",
        x: 49,
        y: 56,
      }),
      p("paper-room", "desk-sleeve", {
        brand: "Hender Scheme",
        name: "Vegetable-Tanned Document Sleeve",
        price: 186,
        category: "Objects",
        note: "Untreated leather that starts the colour of rice paper and darkens to tea over a year of handling.",
        x: 83,
        y: 57,
      }),
      p("paper-room", "linen-runner", {
        brand: "Fog Linen Work",
        name: "Washed Linen Floor Runner",
        price: 98,
        category: "Textiles",
        note: "Heavyweight Lithuanian linen with a slubbed hand, made to soften the clack of chair legs on pale oak boards.",
      }),
    ],
  },
  {
    id: "filament-walnut",
    title: "Filament & Walnut",
    dateline: "A night-shift desk in a Lisbon walk-up",
    mood: "Warm Analog",
    budget: "Under $600",
    photo: "1593062096033-9a26b09da705",
    photoCredit: "Unsplash",
    story:
      "Built for the hour after dinner when the screen gets dimmer and the bulb gets louder. Every surface is wood, metal or something that will age well.",
    products: [
      p("filament-walnut", "pipe-lamp", {
        brand: "Schoolhouse",
        name: "Isaac Bare-Bulb Desk Lamp",
        price: 159,
        category: "Lighting",
        note: "A bent steel stem and an exposed 2200K filament that glows like a coal rather than a screen.",
        x: 49,
        y: 22,
      }),
      p("filament-walnut", "laptop-riser", {
        brand: "Grovemade",
        name: "Walnut Laptop Stand",
        price: 129,
        category: "Tech",
        note: "A single block of oiled American walnut with a felt underside, tilting the screen up without a hint of plastic.",
      }),
      p("filament-walnut", "radio", {
        brand: "Sangean",
        name: "WR-16 Walnut Table Radio",
        price: 139,
        category: "Tech",
        note: "A walnut cabinet and a single weighted tuning dial, tuned by feel, the way radios were meant to be.",
      }),
      p("filament-walnut", "desk-pad", {
        brand: "Orbitkey",
        name: "Leather Desk Mat, Cognac",
        price: 79,
        category: "Objects",
        note: "Full-grain leather that picks up every coffee ring and wrist rest as a kind of diary.",
      }),
      p("filament-walnut", "butcher-top", {
        brand: "IKEA",
        name: "Lagkapten Desk, Walnut Effect",
        price: 89,
        category: "Furniture",
        note: "A walnut-effect slab on slim legs, the classic budget move that still reads as joinery from across the room.",
        x: 80,
        y: 64,
      }),
    ],
  },
  {
    id: "afterglow-rig",
    title: "Afterglow Rig",
    dateline: "A composer's edit suite, Brooklyn Navy Yard",
    mood: "Midnight Studio",
    budget: "Dream Setup $2k+",
    photo: "1593640408182-31c70c8268f5",
    photoCredit: "Unsplash",
    story:
      "Mixing at 2am asks for light you can feel rather than see. Cool hardware, warm timber underneath it, and no overhead bulb at all.",
    products: [
      p("afterglow-rig", "tower", {
        brand: "Alienware",
        name: "Aurora R16 Desktop",
        price: 2199,
        category: "Tech",
        note: "A pale, softly curved chassis with a single halo of light that reads more as sculpture than as a gaming tower.",
      }),
      p("afterglow-rig", "monitor", {
        brand: "Alienware",
        name: "34\" QD-OLED Curved Monitor",
        price: 899,
        category: "Tech",
        note: "Deep inky blacks with a gentle 1800R curve that wraps the session around you like a booth.",
        x: 66,
        y: 36,
      }),
      p("afterglow-rig", "light-bar", {
        brand: "BenQ",
        name: "ScreenBar Halo Monitor Light",
        price: 179,
        category: "Lighting",
        note: "An asymmetric beam that washes the desk without touching the screen, with a rear glow set to dim amber.",
      }),
      p("afterglow-rig", "keyboard", {
        brand: "Keychron",
        name: "Q1 Max Aluminium Keyboard",
        price: 219,
        category: "Tech",
        note: "A CNC-milled aluminium case with a gasket mount, so every keystroke lands with a soft, muffled thock.",
        x: 42,
        y: 85,
      }),
      p("afterglow-rig", "desk-mat", {
        brand: "Grovemade",
        name: "Wool Felt Desk Pad, Charcoal",
        price: 90,
        category: "Textiles",
        note: "Dense merino felt that absorbs both sound and light, keeping the desk surface matte and silent.",
        x: 68,
        y: 85,
      }),
      p("afterglow-rig", "oak-desk", {
        brand: "Ethnicraft",
        name: "Oak Bok Desk",
        price: 1490,
        category: "Furniture",
        note: "Solid European oak with rounded edges, its warm grain the one analog thing in a room full of signal.",
        x: 18,
        y: 71,
      }),
    ],
  },
  {
    id: "long-living",
    title: "The Long Living Room",
    dateline: "A south-facing loft in Mexico City's Roma Norte",
    mood: "Sunlit Botanical",
    budget: "Dream Setup $2k+",
    photo: "1600210492486-724fe5c67fb0",
    photoCredit: "Unsplash",
    story:
      "A room arranged around where the sun lands at four o'clock. Leather, travertine-toned oak and a plant tall enough to count as a resident.",
    products: [
      p("long-living", "gallery-frames", {
        brand: "Artifact Uprising",
        name: "Black Walnut Gallery Grid, 16 Frames",
        price: 1120,
        category: "Wall",
        note: "Sixteen identical slim frames hung on a strict grid, so the photographs do the talking and the walls stay calm.",
        x: 27,
        y: 30,
      }),
      p("long-living", "ficus", {
        brand: "The Sill",
        name: "Ficus Lyrata, 6ft, Terracotta Pot",
        price: 289,
        category: "Plants",
        note: "Broad, leathery leaves that catch side light like stained glass, set in an unglazed pot that breathes.",
        x: 70,
        y: 34,
      }),
      p("long-living", "coffee-table", {
        brand: "Menu",
        name: "Androgyne Round Lounge Table",
        price: 1095,
        category: "Furniture",
        note: "A solid oak drum with a shelf below, its stepped silhouette borrowed from a 1930s cinema foyer.",
        x: 50,
        y: 68,
      }),
      p("long-living", "leather-sofa", {
        brand: "Article",
        name: "Timber Leather Sofa, Charme Tan",
        price: 1999,
        category: "Seating",
        note: "Semi-aniline leather that creases and darkens where you sit, recording a decade of Sunday afternoons.",
        x: 85,
        y: 54,
      }),
      p("long-living", "lounge-chair", {
        brand: "Frama",
        name: "Bauhaus Sling Lounge Chair",
        price: 1350,
        category: "Seating",
        note: "Bent tubular steel and a single sling of bone-white canvas, more line drawing than furniture.",
        x: 17,
        y: 58,
      }),
      p("long-living", "basket", {
        brand: "Ferm Living",
        name: "Braided Seagrass Floor Basket",
        price: 139,
        category: "Objects",
        note: "Hand-braided seagrass in a loose, uneven weave that keeps throws within reach and plants within a soft border.",
        x: 77,
        y: 62,
      }),
    ],
  },
  {
    id: "low-hours",
    title: "Low Hours",
    dateline: "A bedroom above the river in Copenhagen's Christianshavn",
    mood: "Midnight Studio",
    budget: "$600–$1,800",
    photo: "1616594039964-ae9021a400a0",
    photoCredit: "Unsplash",
    story:
      "Charcoal walls make the room feel like a jewellery box after dark. Brass, bouclé and fleece pick up whatever light is left.",
    products: [
      p("low-hours", "pendant", {
        brand: "Lumens",
        name: "Six-Arm Brass Sputnik Pendant",
        price: 289,
        category: "Lighting",
        note: "Brushed brass arms ending in frosted globes, scattering a low warm glow like a constellation on a dimmer.",
        x: 40,
        y: 25,
      }),
      p("low-hours", "canvas-pair", {
        brand: "Juniper Print Shop",
        name: "Plaster Relief Canvas Diptych",
        price: 140,
        category: "Wall",
        note: "Thick troweled gesso in chalk white, which turns into topography as soon as the lamp clicks on.",
        x: 23,
        y: 33,
      }),
      p("low-hours", "channel-bed", {
        brand: "Castlery",
        name: "Channel-Tufted Upholstered Bed, Queen",
        price: 899,
        category: "Furniture",
        note: "Vertical channels of soft ivory performance velvet, curving at the foot like the hull of a small boat.",
        x: 36,
        y: 68,
      }),
      p("low-hours", "fleece-stools", {
        brand: "Urban Outfitters",
        name: "Faux Sheepskin Brass-Leg Stool",
        price: 149,
        category: "Seating",
        note: "A shaggy cream fleece cushion perched on thin gold legs, equal parts footrest and soft sculpture.",
        x: 75,
        y: 70,
      }),
      p("low-hours", "table-lamp", {
        brand: "Pooky",
        name: "Pleated Linen Bedside Lamp",
        price: 118,
        category: "Lighting",
        note: "A hand-pleated linen shade that dims the bulb to a candle-warm 2700K glow across charcoal paint.",
        x: 51,
        y: 47,
      }),
      p("low-hours", "zebra-rug", {
        brand: "Loloi",
        name: "Graphic Stripe Hand-Tufted Rug, 5×7",
        price: 189,
        category: "Textiles",
        note: "Black and ecru wool in hypnotic chevrons that ground the pale bed and keep bare feet warm.",
        x: 30,
        y: 85,
      }),
    ],
  },
  {
    id: "greenhouse-table",
    title: "Greenhouse Table",
    dateline: "A rented corner in a Melbourne sunroom",
    mood: "Sunlit Botanical",
    budget: "Under $600",
    photo: "1519710164239-da123dc03ef4",
    photoCredit: "Unsplash",
    story:
      "Proof that a rental corner and a modest budget can still feel like a conservatory. White, woven, and green wherever the light reaches.",
    products: [
      p("greenhouse-table", "arc-lamp", {
        brand: "IKEA",
        name: "Arc Floor Lamp, Brushed Nickel",
        price: 89,
        category: "Lighting",
        note: "A long brushed-nickel arc that reaches over the table like a reading arm, its dome hung exactly at eye height.",
        x: 83,
        y: 23,
      }),
      p("greenhouse-table", "olive-stem", {
        brand: "Afloral",
        name: "Preserved Olive Branch in Glass Vase",
        price: 54,
        category: "Plants",
        note: "Silvery leaves in a thin clear vessel, a zero-maintenance hint of a Mediterranean courtyard.",
        x: 23,
        y: 42,
      }),
      p("greenhouse-table", "cafe-table", {
        brand: "Threshold",
        name: "Round Bistro Table, Ø60, White",
        price: 119,
        category: "Furniture",
        note: "A lacquered round top on four slim legs, small enough for tea for two and steady enough for a laptop.",
        x: 41,
        y: 50,
      }),
      p("greenhouse-table", "chair", {
        brand: "Article",
        name: "Bentwood Dining Chair, Bleached",
        price: 159,
        category: "Seating",
        note: "Steam-bent ash washed nearly white, so it practically disappears into the sunlit wall behind it.",
        x: 68,
        y: 47,
      }),
      p("greenhouse-table", "planter", {
        brand: "Bloomscape",
        name: "Bird of Paradise in Stoneware Planter",
        price: 95,
        category: "Plants",
        note: "Paddle-shaped leaves fanning out of a matte white stoneware pot, giving a corner the scale of a palm house.",
        x: 83,
        y: 46,
      }),
      p("greenhouse-table", "shag-rug", {
        brand: "Rugs USA",
        name: "Round Cloud Shag Rug, 4ft",
        price: 69,
        category: "Textiles",
        note: "Deep, cloud-soft pile in undyed cream that turns a hard floor into somewhere you'd happily sit.",
        x: 42,
        y: 84,
      }),
    ],
  },
];

export const ALL_PRODUCTS: Product[] = SETUPS.flatMap((s) => s.products);

export const PRODUCT_INDEX: Record<string, { product: Product; setup: Setup }> =
  Object.fromEntries(
    SETUPS.flatMap((setup) =>
      setup.products.map((product) => [product.id, { product, setup }]),
    ),
  );

export const FEATURED_ID = "paper-room";

export function setupTotal(setup: Setup) {
  return setup.products.reduce((sum, item) => sum + item.price, 0);
}
