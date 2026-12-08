/**
 * TALO 3D room builder: turns a RoomLayout into a Three.js scene.
 *
 * Everything is procedural: geometry from boxes, cylinders and spheres, and
 * every texture painted on a <canvas> at runtime. No models, images or HDRs
 * are fetched, so the build never depends on an outside asset.
 *
 * Units: the `plan` group is modelled in inches and scaled to metres, so
 * plan (x, y) lands at world (x, ·, y) × 0.0254 with Y up. Looking straight
 * down, the world reads the same way round as the drafting sheet.
 *
 * Each piece is built in its own frame: local X along the wall it backs onto
 * (its footprint `w`), local Z into the room (`h`, front faces +Z), Y up,
 * origin at the centre of the footprint on the floor or on its host's top.
 * Rotation about Y by −box.a turns that frame onto the plan.
 *
 * Only this module and the first-person view import three, and both load on
 * demand, so the home page bundle stays free of it.
 */

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { RectAreaLightUniformsLib } from "three/examples/jsm/lights/RectAreaLightUniformsLib.js";
import type { CatalogItem, Style } from "@/data/catalog";
import {
  framePoint,
  pointInPolygon,
  pointSegmentDistance,
  type OBox,
  type Opening,
  type PlacedItem,
  type Pt,
  type RoomLayout,
  type Segment,
} from "@/lib/roomEngine";

/* ───────────────────────────── Dimensions ───────────────────────────── */

/** Metres per inch. */
export const IN = 0.0254;
/** Ceiling height, inches (9 ft). */
export const CEILING = 108;
/** Eye height, inches (5 ft 6 in). */
export const EYE = 66;
/** How close the viewer may walk to a wall, inches. */
export const BODY_RADIUS = 10;

const DOOR_H = 80;
const SILL = 30;
const HEAD = 80;
/** Wall depth shown in the reveals of doors and windows. */
const WALL_T = 6;

/* ───────────────────────────── Palette ─────────────────────────────
   Material colours only. They follow the Warm Brutalist palette: paper,
   linen, timber, espresso. No pure white or black anywhere. */

const C = {
  plaster: "#EEE8DC",
  ceiling: "#F2EDE3",
  trim: "#F1ECE2",
  linen: "#D8CDB9",
  paper: "#EAE3D5",
  espresso: "#262320",
  graphite: "#3A3734",
  steel: "#8C857B",
  brass: "#B08A4E",
  leaf: "#5C6B48",
  leafDark: "#44523A",
  clay: "#B0674B",
  ceramic: "#E3DACB",
  screen: "#1C1A18",
  lamp2700: "#FF9E44",
  sunDay: "#FFE6C2",
} as const;

/** Picks a timber, metal or fabric tone from words in the product name. */
function toneOf(item: CatalogItem, fallback: string): string {
  const s = `${item.name} ${item.id}`.toLowerCase();
  const table: [RegExp, string][] = [
    [/white stained oak/, "#D9CBB2"],
    [/walnut/, "#6E4A33"],
    [/acorn/, "#A97C51"],
    [/rustic brown/, "#7A5536"],
    [/dark brown/, "#4B3528"],
    [/bamboo/, "#D1B37C"],
    [/ash/, "#CDB38F"],
    [/pine/, "#D5B381"],
    [/birch/, "#D8C19A"],
    [/oak/, "#BE9668"],
    [/tan leather|tan\b/, "#9C603A"],
    [/navy/, "#2F3848"],
    [/charcoal/, "#33302C"],
    [/graphite|black|jet/, "#262321"],
    [/dark grey/, "#3C3A37"],
    [/beige/, "#CDBFA4"],
    [/linen/, "#CFC4AF"],
    [/natural/, "#D3C3A2"],
    [/white|opal/, "#E8E2D6"],
  ];
  return table.find(([re]) => re.test(s))?.[1] ?? fallback;
}

/* ───────────────────────────── Procedural textures ───────────────────────────── */

function rng(seedText: string) {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i++) h = Math.imul(h ^ seedText.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Paint = (g: CanvasRenderingContext2D, size: number, r: () => number) => void;

function canvasTexture(key: string, size: number, paint: Paint, anisotropy: number): THREE.CanvasTexture {
  const el = document.createElement("canvas");
  el.width = size;
  el.height = size;
  const g = el.getContext("2d");
  if (g) paint(g, size, rng(key));
  const tex = new THREE.CanvasTexture(el);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

/** Hand-trowelled plaster: a warm paper field with soft clouds and fine grit. */
const paintPlaster: Paint = (g, s, r) => {
  g.fillStyle = "#ECE6DA";
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 260; i++) {
    const x = r() * s;
    const y = r() * s;
    const rad = 18 + r() * 70;
    const light = r() > 0.5;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, light ? "rgba(250,247,240,0.14)" : "rgba(196,184,164,0.06)");
    grd.addColorStop(1, "rgba(236,230,218,0)");
    g.fillStyle = grd;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = r() > 0.5 ? "rgba(150,136,116,0.10)" : "rgba(250,246,238,0.16)";
    g.fillRect(r() * s, r() * s, 1, 1);
  }
};

/** Oak plank floor: 6-inch boards, staggered butt joints, grain streaks. One tile is 48 in. */
const paintPlanks: Paint = (g, s, r) => {
  const boards = 8;
  const bw = s / boards;
  const tones = ["#B88E62", "#C29A6C", "#AE8457", "#BD9466", "#B38959", "#C7A174"];
  for (let b = 0; b < boards; b++) {
    let y = -r() * s;
    while (y < s) {
      const len = s * (0.45 + r() * 0.5);
      g.fillStyle = tones[Math.floor(r() * tones.length)]!;
      g.fillRect(b * bw, y, bw, len);
      // grain
      for (let k = 0; k < 14; k++) {
        const gx = b * bw + 2 + r() * (bw - 4);
        g.strokeStyle = r() > 0.5 ? "rgba(92,62,36,0.16)" : "rgba(236,210,170,0.14)";
        g.lineWidth = 0.6 + r() * 1.2;
        g.beginPath();
        g.moveTo(gx, y);
        g.bezierCurveTo(gx + (r() - 0.5) * 6, y + len * 0.3, gx + (r() - 0.5) * 6, y + len * 0.7, gx + (r() - 0.5) * 4, y + len);
        g.stroke();
      }
      g.fillStyle = "rgba(60,40,24,0.55)";
      g.fillRect(b * bw, y, bw, 1.5);
      y += len;
    }
    g.fillStyle = "rgba(60,40,24,0.5)";
    g.fillRect(b * bw, 0, 1.5, s);
  }
};

/** Polished concrete: warm grey with aggregate flecks and faint trowel arcs. */
const paintConcrete: Paint = (g, s, r) => {
  g.fillStyle = "#A9A196";
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 160; i++) {
    const x = r() * s;
    const y = r() * s;
    const rad = 30 + r() * 120;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, r() > 0.5 ? "rgba(190,182,170,0.25)" : "rgba(130,122,112,0.18)");
    grd.addColorStop(1, "rgba(169,161,150,0)");
    g.fillStyle = grd;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  for (let i = 0; i < 40; i++) {
    g.strokeStyle = "rgba(210,202,190,0.10)";
    g.lineWidth = 2 + r() * 6;
    g.beginPath();
    g.arc(r() * s, r() * s, 60 + r() * 200, r() * 6, r() * 6 + 1.2);
    g.stroke();
  }
  for (let i = 0; i < 7000; i++) {
    g.fillStyle = r() > 0.5 ? "rgba(90,84,76,0.22)" : "rgba(220,214,204,0.22)";
    g.fillRect(r() * s, r() * s, 1 + r(), 1 + r());
  }
  // control joints every tile
  g.fillStyle = "rgba(80,74,66,0.35)";
  g.fillRect(0, 0, s, 2);
  g.fillRect(0, 0, 2, s);
};

/** Light grain used as a multiplier over any timber colour. */
const paintGrain: Paint = (g, s, r) => {
  g.fillStyle = "#EFE7DA";
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 140; i++) {
    const y = r() * s;
    g.strokeStyle = r() > 0.5 ? "rgba(120,96,70,0.14)" : "rgba(255,248,236,0.12)";
    g.lineWidth = 0.6 + r() * 2.2;
    g.beginPath();
    g.moveTo(0, y);
    for (let x = 0; x <= s; x += s / 8) g.lineTo(x, y + Math.sin(x * 0.02 + i) * (2 + r() * 4));
    g.stroke();
  }
};

/** Brushed metal: long horizontal streaks, used as a multiplier over brass or matte black. */
const paintBrushed: Paint = (g, s, r) => {
  g.fillStyle = "#E4DED3";
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 900; i++) {
    const y = r() * s;
    g.strokeStyle = r() > 0.5 ? "rgba(255,250,240,0.22)" : "rgba(70,60,50,0.14)";
    g.lineWidth = 0.4 + r() * 0.8;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(s, y + (r() - 0.5) * 2);
    g.stroke();
  }
};

/** Woven upholstery: a fine cross-hatch multiplier. */
const paintWeave: Paint = (g, s, r) => {
  g.fillStyle = "#EEE8DE";
  g.fillRect(0, 0, s, s);
  for (let y = 0; y < s; y += 3) {
    g.fillStyle = `rgba(110,96,80,${0.05 + r() * 0.06})`;
    g.fillRect(0, y, s, 1);
  }
  for (let x = 0; x < s; x += 3) {
    g.fillStyle = `rgba(255,250,240,${0.05 + r() * 0.06})`;
    g.fillRect(x, 0, 1, s);
  }
  for (let i = 0; i < 3000; i++) {
    g.fillStyle = "rgba(90,78,64,0.08)";
    g.fillRect(r() * s, r() * s, 2, 1);
  }
};

/** A rug, painted to read like its catalog name: jute, shag, medallion, low pile. */
function paintRug(item: CatalogItem): Paint {
  const id = item.id;
  return (g, s, r) => {
    const field = (base: string, fleck: [string, string], n = 16000) => {
      g.fillStyle = base;
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < n; i++) {
        g.fillStyle = r() > 0.5 ? fleck[0] : fleck[1];
        g.fillRect(r() * s, r() * s, 1 + r() * 2, 1 + r() * 2);
      }
    };
    if (/jute|lohals|rigo/.test(id)) {
      field("#C2A77B", ["rgba(120,90,52,0.25)", "rgba(230,210,170,0.25)"], 6000);
      // chunky braided weave
      const step = s / 40;
      for (let y = 0; y < s; y += step) {
        for (let x = 0; x < s; x += step) {
          const dir = (Math.floor(x / step) + Math.floor(y / step)) % 2;
          g.strokeStyle = dir ? "rgba(110,82,46,0.28)" : "rgba(236,214,174,0.22)";
          g.lineWidth = step * 0.35;
          g.beginPath();
          if (dir) {
            g.moveTo(x, y + step * 0.5);
            g.lineTo(x + step, y + step * 0.5);
          } else {
            g.moveTo(x + step * 0.5, y);
            g.lineTo(x + step * 0.5, y + step);
          }
          g.stroke();
        }
      }
      g.strokeStyle = "rgba(96,70,40,0.5)";
      g.lineWidth = s * 0.02;
      g.strokeRect(s * 0.02, s * 0.02, s * 0.96, s * 0.96);
    } else if (/shag/.test(id)) {
      field("#3A3632", ["rgba(20,18,16,0.5)", "rgba(110,102,94,0.35)"], 26000);
    } else if (/layla|kamran/.test(id)) {
      const spice = /layla/.test(id);
      field(spice ? "#B9714C" : "#A65B3C", ["rgba(70,40,26,0.2)", "rgba(236,200,170,0.18)"], 12000);
      const ink = spice ? "rgba(52,62,78,0.55)" : "rgba(64,40,30,0.45)";
      const cream = "rgba(234,222,200,0.55)";
      g.lineWidth = s * 0.012;
      for (const [inset, col] of [
        [0.04, ink],
        [0.08, cream],
        [0.12, ink],
      ] as const) {
        g.strokeStyle = col;
        g.strokeRect(s * inset, s * inset, s * (1 - inset * 2), s * (1 - inset * 2));
      }
      g.save();
      g.translate(s / 2, s / 2);
      for (let k = 0; k < 3; k++) {
        g.rotate(Math.PI / 4);
        g.strokeStyle = k % 2 ? cream : ink;
        g.lineWidth = s * 0.01;
        const m = s * (0.22 - k * 0.05);
        g.strokeRect(-m, -m, m * 2, m * 2);
      }
      g.restore();
      // worn, vintage wash
      for (let i = 0; i < 40; i++) {
        const x = r() * s;
        const y = r() * s;
        const rad = 20 + r() * 80;
        const grd = g.createRadialGradient(x, y, 0, x, y, rad);
        grd.addColorStop(0, "rgba(232,214,190,0.16)");
        grd.addColorStop(1, "rgba(232,214,190,0)");
        g.fillStyle = grd;
        g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
    } else if (/sierra/.test(id)) {
      field("#BDB4A5", ["rgba(120,112,100,0.18)", "rgba(240,234,222,0.2)"]);
      g.strokeStyle = "rgba(150,140,126,0.35)";
      g.lineWidth = s * 0.006;
      for (let y = s * 0.1; y < s; y += s * 0.1) {
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(s, y);
        g.stroke();
      }
    } else {
      field("#D0C6B3", ["rgba(140,128,110,0.16)", "rgba(244,238,226,0.2)"]);
      g.strokeStyle = "rgba(120,108,92,0.3)";
      g.lineWidth = s * 0.015;
      g.strokeRect(s * 0.05, s * 0.05, s * 0.9, s * 0.9);
    }
  };
}

/** A monitor's wallpaper: warm charcoal with a soft amber horizon. Light, not decoration. */
const paintScreen: Paint = (g, s, r) => {
  const grd = g.createLinearGradient(0, 0, 0, s);
  grd.addColorStop(0, "#2A2420");
  grd.addColorStop(0.62, "#6B4632");
  grd.addColorStop(1, "#D98A57");
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
  g.fillStyle = "rgba(245,242,235,0.85)";
  g.fillRect(s * 0.08, s * 0.1, s * 0.3, s * 0.02);
  g.fillRect(s * 0.08, s * 0.15, s * 0.18, s * 0.015);
  for (let i = 0; i < 400; i++) {
    g.fillStyle = `rgba(245,230,210,${r() * 0.05})`;
    g.fillRect(r() * s, r() * s, 1, 1);
  }
};

/** The view out of the window: a bright, warm diffused sky. It is the light source. */
const paintSky: Paint = (g, s) => {
  const grd = g.createLinearGradient(0, 0, 0, s);
  grd.addColorStop(0, "#FBF4E6");
  grd.addColorStop(0.55, "#F7E9D0");
  grd.addColorStop(1, "#E9D2AE");
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
};

/* ───────────────────────────── Materials ───────────────────────────── */

interface Kit {
  anisotropy: number;
  grain: THREE.Texture;
  weave: THREE.Texture;
  brushed: THREE.Texture;
  cache: Map<string, THREE.Material>;
  /** Every texture painted for this room, so it can all be freed on exit. */
  textures: THREE.Texture[];
}

function wood(kit: Kit, tone: string, rough = 0.62): THREE.MeshStandardMaterial {
  const key = `wood:${tone}:${rough}`;
  let m = kit.cache.get(key) as THREE.MeshStandardMaterial | undefined;
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: tone, map: kit.grain, roughness: rough, metalness: 0 });
    kit.cache.set(key, m);
  }
  return m;
}

function fabric(kit: Kit, tone: string): THREE.MeshStandardMaterial {
  const key = `fabric:${tone}`;
  let m = kit.cache.get(key) as THREE.MeshStandardMaterial | undefined;
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: tone, map: kit.weave, roughness: 0.94, metalness: 0 });
    kit.cache.set(key, m);
  }
  return m;
}

function matte(kit: Kit, tone: string, rough = 0.8, metal = 0): THREE.MeshStandardMaterial {
  const key = `matte:${tone}:${rough}:${metal}`;
  let m = kit.cache.get(key) as THREE.MeshStandardMaterial | undefined;
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: tone, roughness: rough, metalness: metal, map: metal > 0.3 ? kit.brushed : null });
    kit.cache.set(key, m);
  }
  return m;
}

/* ───────────────────────────── Mesh helpers (inches) ───────────────────────────── */

function shade<T extends THREE.Object3D>(o: T, cast = true): T {
  o.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) {
      c.castShadow = cast;
      c.receiveShadow = true;
    }
  });
  return o;
}

/** A box by its size, centred at (x, y, z). */
function box(parent: THREE.Object3D, w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.05, w), Math.max(0.05, h), Math.max(0.05, d)), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function cyl(parent: THREE.Object3D, rTop: number, rBot: number, h: number, mat: THREE.Material, x = 0, y = 0, z = 0, seg = 24) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, seg), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function ball(parent: THREE.Object3D, r: number, mat: THREE.Material, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 18), mat);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/** A soft cushion: a rounded box, so upholstery reads as stuffed rather than cut. */
function cushion(parent: THREE.Object3D, w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number) {
  const r = Math.max(0.3, Math.min(w, h, d) * 0.42);
  const m = new THREE.Mesh(new RoundedBoxGeometry(Math.max(0.6, w), Math.max(0.6, h), Math.max(0.6, d), 4, r), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/* ───────────────────────────── Furniture ───────────────────────────── */

/** Light sources a piece carries, in its own inch frame. */
interface LampSpec {
  at: THREE.Vector3;
  /** Relative brightness: floor lamps 1, desk lamps about 0.5. */
  power: number;
}

interface Built {
  group: THREE.Group;
  lamps: LampSpec[];
  /** Materials that glow at night (lamp shades) or always (screens). */
  glow: THREE.MeshStandardMaterial[];
  screens: THREE.MeshStandardMaterial[];
}

/** Top height of a host piece, inches. Surface items stand on it. */
export function topOf(item: CatalogItem): number {
  if (item.category === "desk") return 29.5;
  const table: Record<string, number> = {
    "storage-ikea-kallax-2x4": 57.75,
    "storage-ikea-bror": 74,
    "storage-ikea-ivar-2-section": 70,
    "storage-ikea-alex-drawers": 27.5,
    "storage-muji-oak-stacking-shelf": 32,
    "storage-westelm-midcentury-dresser": 31,
    "storage-crate-tate-credenza": 26,
    "storage-usm-haller-sideboard": 25,
  };
  return table[item.id] ?? (item.tall ? 58 : 30);
}

function buildDesk(kit: Kit, item: CatalogItem, w: number, d: number, out: Built) {
  const g = out.group;
  const tone = toneOf(item, "#BE9668");
  const top = 29.5;
  const t = 1.2;
  const topMat = /black/i.test(item.name) ? matte(kit, "#2A2724", 0.55) : wood(kit, tone, 0.5);
  box(g, w, t, d, topMat, 0, top - t / 2, 0);
  const metal = matte(kit, /trotten|white/i.test(item.name) ? "#D9D3C8" : C.graphite, 0.45, 0.6);
  if (/stand/i.test(item.name)) {
    // T-legs: columns, feet and a crossbar.
    for (const sx of [-1, 1]) {
      const x = sx * (w / 2 - 5);
      box(g, 2.6, top - t - 1, 2.6, metal, x, (top - t) / 2, -d * 0.1);
      box(g, 2.4, 1.2, d * 0.86, metal, x, 0.6, 0);
      box(g, 2.2, 1.2, d * 0.66, metal, x, top - t - 0.6, -d * 0.05);
    }
    box(g, w - 12, 1.6, 1.6, metal, 0, top - t - 3, -d * 0.2);
  } else if (/industrial/i.test(item.name)) {
    const iron = matte(kit, "#2B2926", 0.5, 0.5);
    for (const sx of [-1, 1]) {
      const x = sx * (w / 2 - 1.5);
      box(g, 1.2, top - t, 1.2, iron, x, (top - t) / 2, d / 2 - 1.5);
      box(g, 1.2, top - t, 1.2, iron, x, (top - t) / 2, -d / 2 + 1.5);
      box(g, 1.2, 1.2, d - 3, iron, x, 5, 0);
    }
    box(g, w - 3, 0.8, d * 0.55, wood(kit, tone), 0, 6, -d * 0.1);
  } else if (/lagkapten/i.test(item.name)) {
    const ped = matte(kit, "#E6E0D4", 0.6);
    box(g, 14, top - t, d - 2, ped, w / 2 - 8, (top - t) / 2, 0);
    for (let k = 0; k < 5; k++) box(g, 13.6, 0.15, 0.2, matte(kit, "#BDB5A8"), w / 2 - 8, 4 + k * 5, d / 2 - 0.9);
    for (const z of [d / 2 - 2, -d / 2 + 2]) cyl(g, 0.9, 0.9, top - t, matte(kit, "#E6E0D4", 0.5), -w / 2 + 2, (top - t) / 2, z, 16);
  } else {
    // Timber legs with an apron, and a drawer for the mid-century pieces.
    const legMat = wood(kit, tone, 0.6);
    const lean = /mid-?century|juno|tate/i.test(item.name) ? 0.12 : 0;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = cyl(g, 0.95, 0.6, top - t, legMat, sx * (w / 2 - 2.5), (top - t) / 2, sz * (d / 2 - 2.5), 14);
        leg.rotation.z = sx * lean;
        leg.rotation.x = -sz * lean * 0.6;
      }
    }
    box(g, w - 4, 3, d - 4, legMat, 0, top - t - 1.5, 0);
    if (lean) {
      box(g, w * 0.36, 3.2, d - 4, legMat, w * 0.2, top - t - 2.6, 0);
      box(g, 3, 0.5, 0.5, matte(kit, C.brass, 0.35, 0.8), w * 0.2, top - t - 2.6, d / 2 - 1.8);
    }
  }
}

function buildTaskChair(kit: Kit, item: CatalogItem, w: number, d: number, out: Built) {
  const g = out.group;
  const tone = toneOf(item, C.graphite);
  // A tucked chair faces the desk, which sits on its −Z side. Its back is toward the room (+Z).
  const office = /office|ergonomic|leap|aeron|markus/i.test(item.name);
  const seatH = 18;
  if (office) {
    const frame = matte(kit, "#2A2826", 0.5, 0.4);
    const up = fabric(kit, /aeron|graphite/i.test(item.name) ? "#3A3835" : tone === C.graphite ? "#4A4642" : tone);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      const spoke = box(g, 1.2, 1, Math.min(w, d) * 0.45, frame, Math.sin(a) * Math.min(w, d) * 0.22, 2, Math.cos(a) * Math.min(w, d) * 0.22);
      spoke.rotation.y = a;
      ball(g, 1, frame, Math.sin(a) * Math.min(w, d) * 0.44, 1, Math.cos(a) * Math.min(w, d) * 0.44);
    }
    cyl(g, 1.1, 1.3, seatH - 3, frame, 0, (seatH - 3) / 2 + 1.5, 0, 14);
    cushion(g, w * 0.82, 3, d * 0.72, up, 0, seatH, -d * 0.04);
    const back = cushion(g, w * 0.76, 20, 2.6, up, 0, seatH + 13, d * 0.34);
    back.rotation.x = -0.12;
    for (const sx of [-1, 1]) {
      box(g, 1, 7, 1, frame, sx * w * 0.42, seatH + 4, d * 0.05);
      box(g, 2.2, 0.9, d * 0.42, frame, sx * w * 0.42, seatH + 7.5, d * 0.02);
    }
  } else {
    const mat = /navy/i.test(item.name) ? matte(kit, "#2F3848", 0.4, 0.5) : wood(kit, tone, 0.55);
    const legH = seatH - 1;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        cyl(g, 0.6, 0.5, legH, mat, sx * (w / 2 - 2), legH / 2, sz * (d / 2 - 2), 10);
      }
    }
    const seatMat = /cord|wishbone/i.test(item.name) ? fabric(kit, "#D6C29C") : mat;
    box(g, w - 2, 1.2, d - 2, seatMat, 0, seatH, 0);
    for (const sx of [-1, 1]) cyl(g, 0.55, 0.6, 14, mat, sx * (w / 2 - 2), seatH + 7, d / 2 - 2, 10);
    const back = box(g, w - 3, /wishbone|ch24/i.test(item.name) ? 2 : 5, 1.2, mat, 0, seatH + 12.5, d / 2 - 2);
    if (/wishbone|ch24/i.test(item.name)) back.scale.y = 1;
  }
}

function buildLounge(kit: Kit, item: CatalogItem, w: number, d: number, out: Built) {
  const g = out.group;
  const tone = toneOf(item, "#BBA88C");
  if (/cushion/i.test(item.name)) {
    ball(g, Math.min(w, d) / 2, fabric(kit, "#D6C9B1"), 0, 8, 0, 1, 0.55, 1);
    return;
  }
  if (/eames/i.test(item.name)) {
    const shell = wood(kit, "#6E4A33", 0.4);
    const leather = matte(kit, "#262321", 0.45);
    const metal = matte(kit, "#2A2826", 0.4, 0.6);
    cyl(g, 1.2, 1.4, 12, metal, 0, 6, -d * 0.18, 14);
    const seat = new THREE.Group();
    seat.position.set(0, 15, -d * 0.18);
    seat.rotation.x = -0.18;
    box(seat, w * 0.8, 1, d * 0.46, shell, 0, 0, 0);
    cushion(seat, w * 0.72, 4, d * 0.42, leather, 0, 2.6, 0);
    const back = new THREE.Group();
    back.position.set(0, 16, -d * 0.14);
    back.rotation.x = -0.35;
    box(back, w * 0.7, 18, 1, shell, 0, 9, -d * 0.24);
    cushion(back, w * 0.62, 16, 3.5, leather, 0, 9.5, -d * 0.2);
    g.add(seat, back);
    // ottoman
    cyl(g, 1, 1.2, 8, metal, 0, 4, d * 0.32, 12);
    box(g, w * 0.55, 1, d * 0.26, shell, 0, 9, d * 0.32);
    cushion(g, w * 0.5, 3.5, d * 0.22, leather, 0, 11, d * 0.32);
    shade(g);
    return;
  }
  if (/poäng|poang/i.test(item.name)) {
    const birch = wood(kit, "#D8C19A", 0.5);
    const pad = fabric(kit, "#CFC2AA");
    for (const sx of [-1, 1]) {
      const rail = box(g, 1.6, 1.6, d * 0.95, birch, sx * (w / 2 - 1), 8, 0);
      rail.rotation.x = 0.2;
      box(g, 1.6, 1.4, d * 0.8, birch, sx * (w / 2 - 1), 21, d * 0.02);
    }
    const seat = new THREE.Group();
    seat.position.set(0, 14, d * 0.08);
    seat.rotation.x = -0.15;
    cushion(seat, w - 5, 3.5, d * 0.5, pad, 0, 0, 0);
    const back = new THREE.Group();
    back.position.set(0, 16, -d * 0.18);
    back.rotation.x = -0.42;
    cushion(back, w - 6, 24, 3.5, pad, 0, 12, 0);
    g.add(seat, back);
    shade(g);
    return;
  }
  // Wing chair (Strandmon) and any other upholstered armchair.
  const up = fabric(kit, tone === "#BBA88C" ? "#B49F80" : tone);
  const legs = wood(kit, "#5A3E2B", 0.5);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cyl(g, 0.8, 0.6, 5, legs, sx * (w / 2 - 3), 2.5, sz * (d / 2 - 3), 10);
  cushion(g, w, 9, d - 2, up, 0, 9.5, 0);
  cushion(g, w - 10, 4, d * 0.62, up, 0, 16, d * 0.1);
  cushion(g, w - 6, 26, 5, up, 0, 27, -d / 2 + 3.5);
  for (const sx of [-1, 1]) {
    cushion(g, 4.5, 10, d - 6, up, sx * (w / 2 - 2.5), 19, 1);
    cushion(g, 5, 14, 9, up, sx * (w / 2 - 3), 33, -d / 2 + 6);
  }
}

function buildBedOrSofa(kit: Kit, item: CatalogItem, w: number, d: number, out: Built) {
  const g = out.group;
  const n = item.name.toLowerCase();
  const tone = toneOf(item, "#CFC4AF");
  const duvet = fabric(kit, C.paper);
  const pillow = fabric(kit, "#F0EADF");
  if (/day-?bed/.test(n)) {
    const frame = matte(kit, "#E6E0D4", 0.55);
    box(g, w, 12, d, frame, 0, 6, 0);
    box(g, w, 30, 2, frame, 0, 15, -d / 2 + 1);
    for (const sx of [-1, 1]) box(g, 2, 26, d, frame, sx * (w / 2 - 1), 13, 0);
    cushion(g, w - 5, 6, d - 4, duvet, 0, 15, 1);
    for (let k = -1; k <= 1; k++) cushion(g, 20, 14, 5, pillow, k * (w / 3), 24, -d / 2 + 5);
    return;
  }
  if (/\bbed\b/.test(n)) {
    const frameTone = /floyd/.test(n) ? "#D8C19A" : tone;
    const frame = wood(kit, frameTone, 0.55);
    const low = /utåker|utaker/.test(n);
    const deckH = low ? 9 : 12;
    box(g, w, deckH - 2, d, frame, 0, (deckH - 2) / 2 + 1, 0);
    if (/floyd/.test(n)) {
      for (const sx of [-1, 1]) box(g, 1.6, 1.4, d - 2, matte(kit, "#262321", 0.4, 0.5), sx * (w / 2 - 0.8), deckH - 2, 0);
    }
    if (!low) {
      // headboard
      const hb = /thuma/.test(n) ? 28 : 34;
      box(g, w, hb, 2.4, frame, 0, hb / 2 + 2, -d / 2 + 1.2);
      if (/thuma/.test(n)) cushion(g, w - 6, 14, 2.5, fabric(kit, "#D1C3A6"), 0, 24, -d / 2 + 3);
    }
    cushion(g, w - 3, 10, d - 4, fabric(kit, "#F1ECE2"), 0, deckH + 5, 1);
    cushion(g, w - 1, 3, d * 0.66, duvet, 0, deckH + 10.5, d * 0.17);
    cushion(g, w - 4, 1.6, d * 0.18, fabric(kit, "#A8644A"), 0, deckH + 12, d * 0.36);
    const pw = Math.min(26, (w - 10) / 2);
    for (const sx of [-1, 1]) {
      const p = cushion(g, pw, 5, 14, pillow, sx * (pw / 2 + 2), deckH + 13, -d / 2 + 11);
      p.rotation.x = -0.35;
    }
    return;
  }
  // Sofas, loveseats, futons.
  const up = fabric(kit, /leather/.test(n) ? "#9C603A" : tone);
  if (/leather/.test(n)) (up as THREE.MeshStandardMaterial).roughness = 0.55;
  const legs = wood(kit, "#4A3428", 0.5);
  const futon = /futon/.test(n);
  const baseY = futon ? 3 : 6;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cyl(g, 0.9, 0.7, baseY, futon ? matte(kit, C.steel, 0.4, 0.7) : legs, sx * (w / 2 - 3), baseY / 2, sz * (d / 2 - 3), 10);
  const arm = futon ? 0 : 6;
  cushion(g, w, 7, d, up, 0, baseY + 3.5, 0);
  const seats = w > 72 ? 3 : 2;
  const inner = w - arm * 2;
  for (let k = 0; k < seats; k++) {
    const sw = inner / seats;
    cushion(g, sw - 0.6, 5, d - 9, up, -inner / 2 + sw * (k + 0.5), baseY + 9.5, 3.5);
    const back = cushion(g, sw - 0.6, 16, 6, up, -inner / 2 + sw * (k + 0.5), baseY + 19, -d / 2 + 4);
    back.rotation.x = -0.12;
  }
  if (arm) {
    for (const sx of [-1, 1]) cushion(g, arm, 13, d, up, sx * (w / 2 - arm / 2), baseY + 13, 0);
  }
  cushion(g, 18, 14, 4, fabric(kit, "#E7DFCF"), -inner / 2 + 12, baseY + 18, -d / 2 + 9);
}

function lampShade(kit: Kit, tone: string): THREE.MeshStandardMaterial {
  // Each lamp gets its own shade material so it can glow on its own.
  return new THREE.MeshStandardMaterial({
    color: tone,
    emissive: C.lamp2700,
    emissiveIntensity: 0,
    roughness: 0.9,
    side: THREE.DoubleSide,
    map: kit.weave,
  });
}

function buildLighting(kit: Kit, item: CatalogItem, w: number, d: number, out: Built) {
  const g = out.group;
  const id = item.id;
  const metal = matte(kit, /dark grey|black|jet/i.test(item.name) ? "#2D2B28" : "#D8D1C4", 0.4, 0.6);
  const r = Math.min(w, d) / 2;
  const light = (x: number, y: number, z: number, power: number) => out.lamps.push({ at: new THREE.Vector3(x, y, z), power });

  if (/vidja/.test(id)) {
    const s = lampShade(kit, "#EEE7DA");
    out.glow.push(s);
    cyl(g, r * 0.9, r * 0.9, 1, metal, 0, 0.5, 0);
    cyl(g, 0.4, 0.4, 6, metal, 0, 3.5, 0, 8);
    cyl(g, r * 0.7, r * 0.7, 48, s, 0, 31, 0, 28).castShadow = false;
    light(0, 34, 0, 1);
  } else if (/hektar/.test(id)) {
    cyl(g, r * 0.8, r * 0.85, 1.2, metal, 0, 0.6, 0);
    cyl(g, 0.5, 0.5, 62, metal, 0, 31, -r * 0.2, 10);
    const s = lampShade(kit, "#2D2B28");
    s.emissiveIntensity = 0;
    out.glow.push(s);
    const bell = cyl(g, 3, 7.5, 9, metal, 0, 60, r * 0.25, 24);
    bell.rotation.x = 0.4;
    const bulb = ball(g, 2.4, s, 0, 56.5, r * 0.45);
    bulb.castShadow = false;
    light(0, 55, r * 0.45, 1);
  } else if (/akari-uf4/.test(id)) {
    const s = lampShade(kit, "#F1EADC");
    out.glow.push(s);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      const leg = cyl(g, 0.25, 0.25, 22, metal, Math.sin(a) * r * 0.45, 11, Math.cos(a) * r * 0.45, 6);
      leg.rotation.z = Math.sin(a) * 0.12;
      leg.rotation.x = -Math.cos(a) * 0.12;
    }
    const lantern = cyl(g, r * 0.82, r * 0.92, 36, s, 0, 40, 0, 28);
    lantern.castShadow = false;
    for (let k = 0; k < 7; k++) cyl(g, r * 0.9, r * 0.9, 0.2, matte(kit, "#CFC5B2"), 0, 23 + k * 5.6, 0, 28).castShadow = false;
    light(0, 40, 0, 1);
  } else if (/hue-go/.test(id)) {
    const s = lampShade(kit, "#EEE7DA");
    out.glow.push(s);
    const dome = ball(g, r, s, 0, 0, 0, 1, 0.75, 1);
    dome.castShadow = false;
    light(0, r * 0.9, 0, 0.35);
  } else if (/screenbar/.test(id)) {
    const bar = matte(kit, "#262321", 0.4, 0.5);
    box(g, w, 1, 1.2, bar, 0, 19, -d * 0.2);
    const s = lampShade(kit, "#E8E2D6");
    out.glow.push(s);
    box(g, w - 2, 0.2, 0.8, s, 0, 18.45, -d * 0.2).castShadow = false;
    light(0, 17.5, 2, 0.3);
  } else if (/key-light/.test(id)) {
    cyl(g, 2.5, 2.5, 0.6, metal, 0, 0.3, 0, 16);
    cyl(g, 0.35, 0.35, 26, metal, 0, 13, 0, 8);
    const frame = matte(kit, "#262321", 0.5);
    box(g, Math.min(w, 13), 9, 1.4, frame, 0, 30, 0).rotation.x = 0.1;
    const s = lampShade(kit, "#E9E3D7");
    out.glow.push(s);
    box(g, Math.min(w, 13) - 1, 8, 0.2, s, 0, 30, 0.72).castShadow = false;
    light(0, 30, 3, 0.45);
  } else if (/anglepoise/.test(id)) {
    const black = matte(kit, "#232120", 0.4, 0.4);
    cyl(g, 3.2, 3.4, 1, black, 0, 0.5, 0, 20);
    const a1 = cyl(g, 0.35, 0.35, 14, black, 0, 7.5, -1.2, 8);
    a1.rotation.x = -0.25;
    const a2 = cyl(g, 0.35, 0.35, 12, black, 0, 17, 2.4, 8);
    a2.rotation.x = 0.9;
    const s = lampShade(kit, "#232120");
    out.glow.push(s);
    const cone = cyl(g, 1.2, 3.2, 5, black, 0, 19, 7, 20);
    cone.rotation.x = 0.9;
    const bulb = ball(g, 1.6, s, 0, 17.2, 8.4);
    bulb.castShadow = false;
    light(0, 16, 9, 0.45);
  } else if (/akari-1a/.test(id)) {
    const s = lampShade(kit, "#F1EADC");
    out.glow.push(s);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      cyl(g, 0.18, 0.18, 4, metal, Math.sin(a) * 2, 2, Math.cos(a) * 2, 6);
    }
    ball(g, Math.min(r, 5), s, 0, 4 + Math.min(r, 5) * 1.2, 0, 1, 1.25, 1).castShadow = false;
    light(0, 10, 0, 0.45);
  } else if (/panthella/.test(id)) {
    const s = lampShade(kit, "#EEE8DC");
    out.glow.push(s);
    cyl(g, 3, 3.6, 0.6, matte(kit, "#E6E0D4", 0.3), 0, 0.3, 0, 24);
    cyl(g, 0.4, 0.9, 9, matte(kit, "#E6E0D4", 0.3), 0, 5, 0, 16);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(Math.min(r, 6.3), 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), s);
    dome.position.set(0, 9.5, 0);
    dome.scale.y = 0.62;
    g.add(dome);
    light(0, 10, 0, 0.5);
  } else {
    // Tokabo and any table lamp: a glass dome on a slim foot.
    const s = lampShade(kit, "#EFE8DA");
    out.glow.push(s);
    cyl(g, 2.4, 2.8, 0.8, metal, 0, 0.4, 0, 20);
    cyl(g, 0.5, 0.7, 6, s, 0, 4, 0, 12);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(Math.min(r, 4.2), 28, 16, 0, Math.PI * 2, 0, Math.PI / 2), s);
    dome.position.set(0, 7, 0);
    dome.scale.y = 0.85;
    g.add(dome);
    light(0, 8, 0, 0.45);
  }
}

function buildRug(kit: Kit, item: CatalogItem, w: number, d: number, out: Built) {
  const tex = canvasTexture(item.id, 512, paintRug(item), kit.anisotropy);
  kit.textures.push(tex);
  const shag = /shag/.test(item.id);
  const mat = new THREE.MeshStandardMaterial({ color: "#F1ECE2", map: tex, roughness: 1 });
  const m = box(out.group, w, shag ? 1 : 0.4, d, mat, 0, shag ? 0.5 : 0.2, 0);
  m.castShadow = false;
}

function buildStorage(kit: Kit, item: CatalogItem, w: number, d: number, out: Built) {
  const g = out.group;
  const id = item.id;
  const H = topOf(item);
  const tone = toneOf(item, "#BE9668");
  const r = rng(id);
  const books = (x0: number, x1: number, y: number, z: number, deep: number, maxH: number) => {
    const spines = ["#A8644A", "#E3DACB", "#3B3936", "#C9B48F", "#6F7A5C", "#D8CDB9", "#8C6A4F"];
    let x = x0 + 0.5;
    while (x < x1 - 1.5) {
      if (r() < 0.18) {
        x += 3 + r() * 4;
        continue;
      }
      const bw = 0.9 + r() * 1.4;
      const bh = maxH * (0.62 + r() * 0.3);
      box(g, bw, bh, deep * (0.7 + r() * 0.2), matte(kit, spines[Math.floor(r() * spines.length)]!, 0.85), x + bw / 2, y + bh / 2, z);
      x += bw + 0.1;
    }
  };

  if (/kallax/.test(id)) {
    const m = wood(kit, tone, 0.6);
    const t = 1.5;
    const cols = 2;
    const rows = 4;
    box(g, t, H, d, m, -w / 2 + t / 2, H / 2, 0);
    box(g, t, H, d, m, w / 2 - t / 2, H / 2, 0);
    for (let k = 0; k <= rows; k++) box(g, w, t, d, m, 0, t / 2 + ((H - t) * k) / rows, 0);
    for (let k = 1; k < cols; k++) box(g, 0.6, H, d, m, -w / 2 + (w * k) / cols, H / 2, 0);
    box(g, w, H, 0.3, m, 0, H / 2, -d / 2 + 0.15);
    const cell = (H - t) / rows;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const x0 = -w / 2 + t + (col * (w - t * 2)) / cols;
        const x1 = x0 + (w - t * 2) / cols;
        const y = t + row * cell;
        const pick = r();
        if (pick < 0.45) books(x0, x1, y, 0, d, cell - 2);
        else if (pick < 0.7) box(g, x1 - x0 - 1.4, cell - 2.4, d - 2, fabric(kit, "#CDBFA4"), (x0 + x1) / 2, y + (cell - 2) / 2, 0.4);
      }
    }
  } else if (/bror|ivar/.test(id)) {
    const steel = /bror/.test(id);
    const post = steel ? matte(kit, "#2A2826", 0.5, 0.6) : wood(kit, "#D5B381", 0.6);
    const shelf = steel ? matte(kit, "#2A2826", 0.5, 0.6) : wood(kit, "#D5B381", 0.6);
    const ps = steel ? 1.2 : 1.6;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(g, ps, H, ps, post, sx * (w / 2 - ps / 2), H / 2, sz * (d / 2 - ps / 2));
    if (!steel) box(g, 1, H, 1, post, 0, H / 2, -d / 2 + 0.5);
    const levels = steel ? 4 : 5;
    for (let k = 0; k < levels; k++) {
      const y = 3 + ((H - 4) * k) / (levels - 1);
      box(g, w - 0.2, 0.9, d - 0.2, shelf, 0, y, 0);
      if (k < levels - 1) {
        const cell = (H - 4) / (levels - 1);
        if (r() < 0.7) books(-w / 2 + 1, w / 2 - 1, y + 0.45, 0, d - 2, Math.min(cell - 2, 12));
        if (r() < 0.4) cyl(g, 2.2, 1.8, 5, matte(kit, C.ceramic, 0.5), w / 2 - 5, y + 3, 0, 18);
      }
    }
  } else if (/muji/.test(id)) {
    const m = wood(kit, "#C9A577", 0.6);
    for (const sx of [-1, 1]) box(g, 0.8, H, d, m, sx * (w / 2 - 0.4), H / 2, 0);
    for (let k = 0; k < 3; k++) box(g, w, 0.8, d, m, 0, 0.4 + (H - 0.8) * (k / 2), 0);
    books(-w / 2 + 1, w / 2 - 1, 0.8, 0, d - 1, 12);
  } else {
    // Closed case goods: dresser, credenza, Alex drawers, USM Haller.
    const usm = /usm/.test(id);
    const alex = /alex/.test(id);
    const body = usm ? matte(kit, "#2E2C2A", 0.35, 0.2) : alex ? matte(kit, "#3B2E26", 0.6) : wood(kit, tone, 0.5);
    const legH = alex ? 0 : usm ? 1.6 : 6;
    if (legH) {
      const legMat = usm ? matte(kit, "#CFC9BE", 0.25, 0.9) : wood(kit, tone, 0.5);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) cyl(g, usm ? 0.5 : 0.9, usm ? 0.5 : 0.6, legH, legMat, sx * (w / 2 - 2), legH / 2, sz * (d / 2 - 2), 10);
    }
    const bodyH = H - legH;
    box(g, w, bodyH, d, body, 0, legH + bodyH / 2, 0);
    const pull = matte(kit, usm ? "#CFC9BE" : C.brass, 0.3, 0.85);
    const groove = matte(kit, usm ? "#1F1D1B" : "#3A2A1E", 0.8);
    const cols = alex ? 1 : /dresser/.test(id) ? 2 : Math.max(2, Math.round(w / 22));
    const rows = alex ? 6 : /dresser/.test(id) ? 3 : 1;
    for (let c = 0; c < cols; c++) {
      for (let k = 0; k < rows; k++) {
        const cw = w / cols;
        const ch = bodyH / rows;
        const x = -w / 2 + cw * (c + 0.5);
        const y = legH + ch * (k + 0.5);
        box(g, cw - 0.4, 0.25, 0.2, groove, x, legH + ch * k + 0.1, d / 2 + 0.05);
        box(g, 0.25, ch, 0.2, groove, -w / 2 + cw * c + 0.1, y, d / 2 + 0.05);
        if (rows > 1 || /credenza/.test(id)) box(g, Math.min(5, cw * 0.3), 0.5, 0.6, pull, x, rows > 1 ? y + ch * 0.2 : y + ch * 0.3, d / 2 + 0.3);
        else box(g, 0.5, 4, 0.6, pull, x + (c % 2 ? -1 : 1) * (cw / 2 - 2), y, d / 2 + 0.3);
      }
    }
    if (usm) {
      const tube = matte(kit, "#CFC9BE", 0.25, 0.9);
      for (const y of [legH, H]) for (const z of [-d / 2, d / 2]) cyl(g, 0.45, 0.45, w, tube, 0, y, z, 10).rotation.z = Math.PI / 2;
    }
  }
}

function buildPlant(kit: Kit, item: CatalogItem, w: number, d: number, out: Built) {
  const g = out.group;
  const r = Math.min(w, d) / 2;
  const id = item.id;
  const rand = rng(id);
  const pot = matte(kit, /fiddle/.test(id) ? C.clay : C.ceramic, 0.75);
  const potH = Math.min(14, r * 1.3);
  cyl(g, r * 0.62, r * 0.48, potH, pot, 0, potH / 2, 0, 28);
  cyl(g, r * 0.56, r * 0.56, 0.4, matte(kit, "#4A3A2E", 1), 0, potH - 0.6, 0, 20);
  const leaf = matte(kit, C.leaf, 0.7);
  const leafDark = matte(kit, C.leafDark, 0.7);
  if (/snake/.test(id)) {
    for (let k = 0; k < 11; k++) {
      const a = rand() * Math.PI * 2;
      const h = 16 + rand() * 18;
      const b = box(g, 2.2, h, 0.4, k % 2 ? leaf : leafDark, Math.cos(a) * r * 0.25, potH + h / 2 - 1, Math.sin(a) * r * 0.25);
      b.rotation.y = a;
      b.rotation.z = (rand() - 0.5) * 0.3;
    }
  } else if (/monstera/.test(id)) {
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2 + rand();
      const reach = r * (0.4 + rand() * 0.5);
      const y = potH + 10 + rand() * 18;
      const stem = cyl(g, 0.25, 0.3, y - potH, leafDark, Math.cos(a) * reach * 0.5, potH + (y - potH) / 2, Math.sin(a) * reach * 0.5, 6);
      stem.rotation.z = Math.cos(a) * 0.4;
      stem.rotation.x = -Math.sin(a) * 0.4;
      const l = ball(g, 6 + rand() * 3, k % 2 ? leaf : leafDark, Math.cos(a) * reach, y, Math.sin(a) * reach, 1, 0.12, 0.8);
      l.rotation.y = -a;
      l.rotation.z = 0.4;
    }
  } else {
    // Fiddle leaf fig: a slim trunk and clusters of broad leaves.
    const trunk = matte(kit, "#6B5442", 0.9);
    cyl(g, 0.6, 0.9, 44, trunk, 0, potH + 22, 0, 8);
    for (let k = 0; k < 26; k++) {
      const a = rand() * Math.PI * 2;
      const y = potH + 22 + rand() * 38;
      const rr = 3 + rand() * (r * 0.8);
      const l = ball(g, 4 + rand() * 1.5, k % 3 ? leaf : leafDark, Math.cos(a) * rr, y, Math.sin(a) * rr, 1, 0.18, 1.3);
      l.rotation.y = -a;
      l.rotation.x = (rand() - 0.5) * 0.8;
    }
  }
}

function buildGear(kit: Kit, item: CatalogItem, w: number, d: number, out: Built) {
  const g = out.group;
  const id = item.id;
  const black = matte(kit, "#232120", 0.45, 0.2);
  if (/ultrafine|studio-display/.test(id)) {
    const alu = matte(kit, /studio/.test(id) ? "#CFC9BE" : "#2A2826", 0.35, 0.7);
    const sw = Math.min(w, 24.5);
    const sh = sw * 0.58;
    box(g, sw * 0.36, 0.5, Math.min(d, 7), alu, 0, 0.25, -0.5);
    const neck = box(g, 2.6, 7, 0.8, alu, 0, 4, -1.8);
    neck.rotation.x = 0.12;
    box(g, sw, sh, 0.9, alu, 0, 6 + sh / 2, -0.6);
    const scr = new THREE.MeshStandardMaterial({
      color: C.screen,
      emissive: "#F5E6D0",
      emissiveMap: (() => {
        const t = canvasTexture(`screen:${id}`, 256, paintScreen, kit.anisotropy);
        kit.textures.push(t);
        return t;
      })(),
      emissiveIntensity: 0.9,
      roughness: 0.25,
    });
    out.screens.push(scr);
    const panel = box(g, sw - 0.8, sh - 0.8, 0.05, scr, 0, 6 + sh / 2, -0.12);
    panel.castShadow = false;
    return;
  }
  if (/keychron/.test(id)) {
    box(g, w, 1, d, matte(kit, "#3B3936", 0.4, 0.5), 0, 0.5, 0);
    for (let row = 0; row < 5; row++) {
      for (let k = 0; k < 14; k++) {
        box(g, w / 15.5, 0.5, d / 6.4, matte(kit, row === 0 && k > 11 ? "#A8644A" : "#D9D2C4", 0.6), -w / 2 + (w / 14) * (k + 0.5), 1.2, -d / 2 + (d / 5.2) * (row + 0.6));
      }
    }
    return;
  }
  if (/audioengine/.test(id)) {
    const sw = Math.min(6, w / 3);
    for (const sx of [-1, 1]) {
      const x = sx * (w / 2 - sw / 2);
      box(g, sw, 10, d, matte(kit, "#E6E0D4", 0.5), x, 5, 0);
      cyl(g, sw * 0.32, sw * 0.32, 0.4, black, x, 3.6, d / 2 + 0.1, 20).rotation.x = Math.PI / 2;
      cyl(g, sw * 0.14, sw * 0.14, 0.4, black, x, 7.6, d / 2 + 0.1, 16).rotation.x = Math.PI / 2;
    }
    return;
  }
  if (/grovemade/.test(id)) {
    const m = wood(kit, toneOf(item, "#6E4A33"), 0.45);
    box(g, w, 0.8, d, m, 0, 4, 0);
    for (const sx of [-1, 1]) box(g, 0.8, 3.6, d, m, sx * (w / 2 - 2), 1.8, 0);
    return;
  }
  if (/beosound/.test(id)) {
    const r = Math.min(w, d) / 2;
    ball(g, r, matte(kit, "#CFC9BE", 0.3, 0.8), 0, r * 0.35, 0, 1, 0.35, 1);
    return;
  }
  if (/lp120|turntable/.test(id)) {
    box(g, w, 3.6, d, black, 0, 1.8, 0);
    cyl(g, 5.8, 5.8, 0.6, matte(kit, "#3B3936", 0.4, 0.6), -w * 0.12, 3.9, 0, 32);
    cyl(g, 5.8, 5.8, 0.1, matte(kit, "#1F1D1B", 0.25), -w * 0.12, 4.25, 0, 32);
    cyl(g, 2, 2, 0.12, matte(kit, "#A8644A", 0.6), -w * 0.12, 4.32, 0, 20);
    const arm = cyl(g, 0.2, 0.2, 8, matte(kit, "#CFC9BE", 0.3, 0.8), w * 0.3, 4.6, -1, 8);
    arm.rotation.x = Math.PI / 2;
    arm.rotation.z = 0.4;
    return;
  }
  // OB-4 and any compact speaker.
  const body = matte(kit, "#E3DACB", 0.55);
  box(g, w, Math.min(8, w * 0.7), d, body, 0, Math.min(8, w * 0.7) / 2, 0);
  for (const sx of [-1, 1]) cyl(g, Math.min(2, w * 0.18), Math.min(2, w * 0.18), 0.3, black, sx * w * 0.25, Math.min(8, w * 0.7) / 2, d / 2 + 0.1, 20).rotation.x = Math.PI / 2;
}

function buildItem(kit: Kit, p: PlacedItem): Built {
  const out: Built = { group: new THREE.Group(), lamps: [], glow: [], screens: [] };
  const { item, box: b } = p;
  const w = b.w;
  const d = b.h;
  switch (item.category) {
    case "desk":
      buildDesk(kit, item, w, d, out);
      break;
    case "seating":
      if (item.mount === "tuck") buildTaskChair(kit, item, w, d, out);
      else buildLounge(kit, item, w, d, out);
      break;
    case "bed_sofa":
      buildBedOrSofa(kit, item, w, d, out);
      break;
    case "lighting":
      buildLighting(kit, item, w, d, out);
      break;
    case "rug":
      buildRug(kit, item, w, d, out);
      break;
    case "storage":
      buildStorage(kit, item, w, d, out);
      break;
    case "tech_decor":
      if (item.mount === "floor") buildPlant(kit, item, w, d, out);
      else buildGear(kit, item, w, d, out);
      break;
  }
  return out;
}

/* ───────────────────────────── Architecture ───────────────────────────── */

interface Cut {
  u0: number;
  u1: number;
  bottom: number;
  top: number;
}

/** Inward normals for every point of a wall's polyline (smooth along curves). */
function pointNormals(s: Segment): Pt[] {
  const pts = s.points;
  return pts.map((_, k) => {
    if (!s.curved) return s.n;
    const a = pts[Math.max(0, k - 1)]!;
    const b = pts[Math.min(pts.length - 1, k + 1)]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: (-dy / len) * s.orient, y: (dx / len) * s.orient };
  });
}

/** Collects wall quads into one geometry, with UVs in 60-inch tiles so plaster never stretches. */
class WallBuilder {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];

  /** A quad from plan point p0 to p1, between heights y0 and y1, facing the room. */
  quad(p0: Pt, p1: Pt, n0: Pt, n1: Pt, y0: number, y1: number, uStart: number, orient: 1 | -1) {
    if (y1 - y0 < 0.01) return;
    const len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    if (len < 0.01) return;
    let [a, b, na, nb, ua, ub] = [p0, p1, n0, n1, uStart, uStart + len];
    if (orient < 0) [a, b, na, nb, ua, ub] = [p1, p0, n1, n0, ub, ua];
    const T = 60;
    const v = (p: Pt, y: number, n: Pt, u: number) => {
      this.pos.push(p.x, y, p.y);
      this.nrm.push(n.x, 0, n.y);
      this.uv.push(u / T, y / T);
    };
    v(a, y0, na, ua);
    v(b, y0, nb, ub);
    v(b, y1, nb, ub);
    v(a, y0, na, ua);
    v(b, y1, nb, ub);
    v(a, y1, na, ua);
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    return g;
  }
}

/** Angle of a wall frame: the same convention as the engine's oriented boxes. */
const frameAngle = (s: Segment) => Math.atan2(s.orient * s.d.y, s.orient * s.d.x);

/** A box in a straight wall's frame: u along the wall, v into the room (negative is outside), y up. */
function wallBox(parent: THREE.Object3D, s: Segment, u: number, v: number, y: number, along: number, deep: number, tall: number, mat: THREE.Material) {
  const c = framePoint(s, u, v);
  const m = box(parent, along, tall, deep, mat, c.x, y, c.y);
  m.rotation.y = -frameAngle(s);
  return m;
}

/* ───────────────────────────── Scene ───────────────────────────── */

export type LightMode = "day" | "night";

export interface RoomScene {
  scene: THREE.Scene;
  /** Where to stand at the start, plan inches, and which way to face (camera yaw, radians). */
  start: { x: number; y: number; yaw: number };
  /** True when a body of BODY_RADIUS fits at plan point p. */
  canStand: (p: Pt, from?: Pt) => boolean;
  /** Where each placed piece's pin floats: top-centre of the piece, world metres. */
  anchors: Map<string, THREE.Vector3>;
  /** Meshes to ray-cast against; furniture carries `userData.itemId` on its group. */
  pickables: THREE.Object3D[];
  /** Blends every light from daylight (0) to after hours (1). */
  setMix: (t: number) => void;
  /** Tone-mapping exposure for a blend value. */
  exposureAt: (t: number) => number;
  dispose: () => void;
}

const mixColor = (a: THREE.Color, b: THREE.Color, t: number, out: THREE.Color) => out.copy(a).lerp(b, t);

function pointInBox(p: Pt, b: OBox, pad: number) {
  const c = Math.cos(b.a);
  const s = Math.sin(b.a);
  const dx = p.x - b.cx;
  const dy = p.y - b.cy;
  const u = dx * c + dy * s;
  const v = -dx * s + dy * c;
  return Math.abs(u) <= b.w / 2 + pad && Math.abs(v) <= b.h / 2 + pad;
}

export function buildRoomScene(layout: RoomLayout, style: Style | "Any", anisotropy: number): RoomScene {
  RectAreaLightUniformsLib.init();

  const scene = new THREE.Scene();
  const plan = new THREE.Group();
  plan.scale.setScalar(IN);
  scene.add(plan);

  const textures: THREE.Texture[] = [];
  const tex = (key: string, size: number, paint: Paint) => {
    const t = canvasTexture(key, size, paint, anisotropy);
    textures.push(t);
    return t;
  };
  const kit: Kit = {
    anisotropy,
    grain: tex("grain", 256, paintGrain),
    weave: tex("weave", 256, paintWeave),
    brushed: tex("brushed", 256, paintBrushed),
    cache: new Map(),
    textures,
  };

  const segs = layout.segments;
  const outline = layout.outline;
  const byId = new Map(segs.map((s) => [s.id, s]));
  const bounds = layout.bounds;
  const span = Math.max(bounds.w, bounds.h);

  /* ── Floor and ceiling ── */
  const concrete = style === "Industrial Loft" || style === "Midnight Studio";
  const floorTex = tex("floor", 1024, concrete ? paintConcrete : paintPlanks);
  floorTex.repeat.set(1 / 48, 1 / 48);
  const floorMat = new THREE.MeshStandardMaterial({ map: floorTex, roughness: concrete ? 0.62 : 0.5, metalness: 0 });
  const floorShape = new THREE.Shape(outline.map((p) => new THREE.Vector2(p.x, -p.y)));
  const floor = new THREE.Mesh(new THREE.ShapeGeometry(floorShape), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  plan.add(floor);

  const plasterTex = tex("plaster", 512, paintPlaster);
  const ceilMat = new THREE.MeshStandardMaterial({ color: C.ceiling, map: plasterTex, roughness: 0.95 });
  const ceilShape = new THREE.Shape(outline.map((p) => new THREE.Vector2(p.x, p.y)));
  const ceilGeo = new THREE.ShapeGeometry(ceilShape);
  const uvs = ceilGeo.getAttribute("uv");
  for (let i = 0; i < uvs.count; i++) uvs.setXY(i, uvs.getX(i) / 60, uvs.getY(i) / 60);
  const ceiling = new THREE.Mesh(ceilGeo, ceilMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = CEILING;
  ceiling.castShadow = true;
  ceiling.receiveShadow = true;
  plan.add(ceiling);

  /* ── Walls with door and window cut-outs ── */
  const wallMat = new THREE.MeshStandardMaterial({ color: C.plaster, map: plasterTex, roughness: 0.92 });
  const trimMat = new THREE.MeshStandardMaterial({ color: C.trim, roughness: 0.5 });
  const revealMat = new THREE.MeshStandardMaterial({ color: "#E6DFD2", map: plasterTex, roughness: 0.92 });
  const gapMat = new THREE.MeshStandardMaterial({ color: "#2B2520", roughness: 1 });
  const walls = new WallBuilder();
  const cutsBy = new Map<string, Cut[]>();
  for (const o of layout.openings) {
    const list = cutsBy.get(o.wall) ?? [];
    list.push({
      u0: o.offsetInches,
      u1: o.offsetInches + o.widthInches,
      bottom: o.kind === "door" ? 0 : SILL,
      top: o.kind === "door" ? DOOR_H : HEAD,
    });
    cutsBy.set(o.wall, list);
  }

  for (const s of segs) {
    const normals = pointNormals(s);
    const cuts = (cutsBy.get(s.id) ?? []).filter(() => !s.curved).sort((a, b) => a.u0 - b.u0);
    if (cuts.length === 0) {
      let u = 0;
      for (let k = 0; k < s.points.length - 1; k++) {
        const p0 = s.points[k]!;
        const p1 = s.points[k + 1]!;
        walls.quad(p0, p1, normals[k]!, normals[k + 1]!, 0, CEILING, u, s.orient);
        // Baseboard along every run.
        const len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
        const mid = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
        const nk = { x: (normals[k]!.x + normals[k + 1]!.x) / 2, y: (normals[k]!.y + normals[k + 1]!.y) / 2 };
        const gap = box(plan, len + 0.6, 0.5, 0.2, gapMat, mid.x + nk.x * 0.1, 0.25, mid.y + nk.y * 0.1);
        gap.rotation.y = -Math.atan2(s.orient * (p1.y - p0.y), s.orient * (p1.x - p0.x));
        gap.castShadow = false;
        const bb = box(plan, len + 0.6, 4.0, 0.75, trimMat, mid.x + nk.x * 0.375, 2.5, mid.y + nk.y * 0.375);
        bb.rotation.y = -Math.atan2(s.orient * (p1.y - p0.y), s.orient * (p1.x - p0.x));
        u += len;
      }
      continue;
    }
    // Straight wall with openings.
    const P = (u: number) => framePoint(s, u, 0);
    let u = 0;
    const runs: [number, number][] = [];
    for (const c of cuts) {
      if (c.u0 > u) {
        walls.quad(P(u), P(c.u0), s.n, s.n, 0, CEILING, u, s.orient);
        runs.push([u, c.u0]);
      }
      walls.quad(P(c.u0), P(c.u1), s.n, s.n, 0, c.bottom, c.u0, s.orient);
      walls.quad(P(c.u0), P(c.u1), s.n, s.n, c.top, CEILING, c.u0, s.orient);
      if (c.bottom > 0) runs.push([c.u0, c.u1]);
      u = c.u1;
    }
    if (u < s.length) {
      walls.quad(P(u), P(s.length), s.n, s.n, 0, CEILING, u, s.orient);
      runs.push([u, s.length]);
    }
    for (const [a, b] of runs) {
      wallBox(plan, s, (a + b) / 2, 0.375, 2.25, b - a + 0.6, 0.75, 4.5, trimMat);
    }
  }
  const wallMesh = new THREE.Mesh(walls.geometry(), wallMat);
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;
  plan.add(wallMesh);

  /* ── Window: reveals, casing, sill, mullions and the glowing sky beyond ── */
  const sky = new THREE.MeshBasicMaterial({ map: tex("sky", 256, paintSky), color: "#FFF6E6" });
  let windowInfo: { centre: Pt; n: Pt; d: Pt; s: Segment; o: Opening } | null = null;
  for (const o of layout.openings) {
    const s = byId.get(o.wall);
    if (!s || s.curved) continue;
    const u0 = o.offsetInches;
    const u1 = u0 + o.widthInches;
    const w = o.widthInches;
    if (o.kind === "window") {
      const midY = (SILL + HEAD) / 2;
      const h = HEAD - SILL;
      wallBox(plan, s, u0 + 0.5, -WALL_T / 2, midY, 1, WALL_T, h, revealMat);
      wallBox(plan, s, u1 - 0.5, -WALL_T / 2, midY, 1, WALL_T, h, revealMat);
      wallBox(plan, s, (u0 + u1) / 2, -WALL_T / 2, HEAD - 0.5, w, WALL_T, 1, revealMat);
      wallBox(plan, s, (u0 + u1) / 2, -WALL_T / 2 + 1.5, SILL + 0.6, w + 4, WALL_T + 3, 1.2, trimMat);
      // casing on the room face
      wallBox(plan, s, u0 - 1.75, 0.4, midY + 1.75, 3.5, 0.8, h + 3.5, trimMat);
      wallBox(plan, s, u1 + 1.75, 0.4, midY + 1.75, 3.5, 0.8, h + 3.5, trimMat);
      wallBox(plan, s, (u0 + u1) / 2, 0.4, HEAD + 1.75, w + 7, 0.8, 3.5, trimMat);
      // steel mullions: two lights over two, slim and dark
      const iron = matte(kit, "#2E2B28", 0.5, 0.4);
      wallBox(plan, s, (u0 + u1) / 2, -WALL_T + 2, midY, 1, 1.2, h, iron);
      wallBox(plan, s, (u0 + u1) / 2, -WALL_T + 2, SILL + h * 0.62, w, 1.2, 1, iron);
      wallBox(plan, s, u0 + 1.5, -WALL_T + 2, midY, 1.2, 1.2, h, iron);
      wallBox(plan, s, u1 - 1.5, -WALL_T + 2, midY, 1.2, 1.2, h, iron);
      wallBox(plan, s, (u0 + u1) / 2, -WALL_T + 2, HEAD - 1.5, w, 1.2, 1.2, iron);
      wallBox(plan, s, (u0 + u1) / 2, -WALL_T + 2, SILL + 1.8, w, 1.2, 1.2, iron);
      // sky panel: a lit plane well outside, no shadows
      const c = framePoint(s, (u0 + u1) / 2, -60);
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(w + 200, 220), sky);
      pane.position.set(c.x, midY + 20, c.y);
      pane.rotation.y = -frameAngle(s);
      plan.add(pane);
      windowInfo = { centre: framePoint(s, (u0 + u1) / 2, 0), n: s.n, d: s.d, s, o };
    } else {
      // Door: reveals, casing, threshold, an open leaf and a hallway beyond.
      wallBox(plan, s, u0 + 0.5, -WALL_T / 2, DOOR_H / 2, 1, WALL_T, DOOR_H, revealMat);
      wallBox(plan, s, u1 - 0.5, -WALL_T / 2, DOOR_H / 2, 1, WALL_T, DOOR_H, revealMat);
      wallBox(plan, s, (u0 + u1) / 2, -WALL_T / 2, DOOR_H - 0.5, w, WALL_T, 1, revealMat);
      wallBox(plan, s, u0 - 1.75, 0.4, (DOOR_H + 3.5) / 2, 3.5, 0.8, DOOR_H + 3.5, trimMat);
      wallBox(plan, s, u1 + 1.75, 0.4, (DOOR_H + 3.5) / 2, 3.5, 0.8, DOOR_H + 3.5, trimMat);
      wallBox(plan, s, (u0 + u1) / 2, 0.4, DOOR_H + 1.75, w + 7, 0.8, 3.5, trimMat);
      wallBox(plan, s, (u0 + u1) / 2, -WALL_T / 2, 0.25, w, WALL_T, 0.5, wood(kit, "#8C6A4F", 0.5));
      // The leaf hangs from the near jamb and stands open about 80 degrees into the room.
      const hinge = framePoint(s, u0 + 1, 1);
      const leaf = new THREE.Group();
      leaf.position.set(hinge.x, 0, hinge.y);
      leaf.rotation.y = -frameAngle(s) - (80 * Math.PI) / 180;
      const leafMat = matte(kit, "#E9E3D7", 0.55);
      box(leaf, w - 2, DOOR_H - 1, 1.6, leafMat, (w - 2) / 2, (DOOR_H - 1) / 2, 0.8);
      for (const y of [18, 54]) box(leaf, w - 10, 0.4, 0.3, matte(kit, "#D6CFC2", 0.6), (w - 2) / 2, y, 1.7);
      ball(leaf, 1.1, matte(kit, C.brass, 0.3, 0.85), w - 5, 36, 2.6);
      ball(leaf, 1.1, matte(kit, C.brass, 0.3, 0.85), w - 5, 36, -1);
      plan.add(leaf);
      // Hallway: an inside-out box behind the opening.
      const hall = new THREE.Mesh(
        new THREE.BoxGeometry(w + 40, DOOR_H + 28, 84),
        new THREE.MeshStandardMaterial({ color: "#DCD3C3", map: plasterTex, roughness: 0.95, side: THREE.BackSide }),
      );
      const hc = framePoint(s, (u0 + u1) / 2, -42 - WALL_T);
      hall.position.set(hc.x, (DOOR_H + 28) / 2, hc.y);
      hall.rotation.y = -frameAngle(s);
      hall.receiveShadow = true;
      plan.add(hall);
    }
  }

  /* ── Furniture ── */
  const pickables: THREE.Object3D[] = [wallMesh];
  const glowMats: THREE.MeshStandardMaterial[] = [];
  const screenMats: THREE.MeshStandardMaterial[] = [];
  const lamps: { light: THREE.PointLight; power: number }[] = [];
  const placedById = new Map(layout.placed.map((p) => [p.item.id, p]));
  for (const p of layout.placed) {
    const built = buildItem(kit, p);
    const host = p.onTopOf ? placedById.get(p.onTopOf) : undefined;
    const baseY = host ? topOf(host.item) : 0;
    built.group.position.set(p.box.cx, baseY, p.box.cy);
    built.group.rotation.y = -p.box.a;
    built.group.userData.itemId = p.item.id;
    if (p.item.mount !== "underlay") shade(built.group);
    plan.add(built.group);
    pickables.push(built.group);
    glowMats.push(...built.glow);
    screenMats.push(...built.screens);
    built.group.updateMatrixWorld(true);
    for (const l of built.lamps) {
      const world = built.group.localToWorld(l.at.clone());
      const light = new THREE.PointLight(C.lamp2700, 0, 9, 2);
      light.position.copy(world);
      if (lamps.length < 2 && l.power >= 0.45) {
        light.castShadow = true;
        light.shadow.mapSize.set(512, 512);
        light.shadow.bias = -0.001;
        light.shadow.radius = 5;
      }
      scene.add(light);
      lamps.push({ light, power: l.power });
    }
  }
  plan.updateMatrixWorld(true);

  /* ── Framed wall art: warm abstract prints on the longest open stretch of wall ── */
  {
    const frameMat = wood(kit, "#4B3528", 0.5);
    const matMat = matte(kit, "#F1ECE2", 0.9);
    const prints = [
      (g: CanvasRenderingContext2D, z: number) => {
        g.fillStyle = "#E9DCC6";
        g.fillRect(0, 0, z, z);
        g.fillStyle = "#D95D39";
        g.beginPath();
        g.arc(z * 0.5, z * 0.46, z * 0.22, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = "#3A3128";
        g.fillRect(z * 0.18, z * 0.78, z * 0.64, z * 0.025);
      },
      (g: CanvasRenderingContext2D, z: number) => {
        g.fillStyle = "#D8CDB9";
        g.fillRect(0, 0, z, z);
        g.fillStyle = "#6F7A5C";
        g.fillRect(z * 0.2, z * 0.2, z * 0.34, z * 0.6);
        g.fillStyle = "#B08A4E";
        g.fillRect(z * 0.5, z * 0.34, z * 0.3, z * 0.46);
      },
    ];
    const candidates = segs
      .filter((s) => !s.curved && !layout.openings.some((o) => o.wall === s.id) && s.length > 60)
      .sort((a, b) => b.length - a.length);
    let hung = 0;
    for (const s of candidates) {
      for (const f of [0.3, 0.7]) {
        if (hung >= 2) break;
        const u = s.length * f;
        const at = framePoint(s, u, 8);
        const blocked = layout.placed.some((p) => p.item.mount !== "underlay" && pointInBox(at, p.box, 4));
        if (blocked) continue;
        const wArt = 18;
        const hArt = 24;
        const grp = new THREE.Group();
        const c = framePoint(s, u, 0.9);
        grp.position.set(c.x, 62, c.y);
        grp.rotation.y = -frameAngle(s);
        box(grp, wArt + 2.4, hArt + 2.4, 1.2, frameMat, 0, 0, 0);
        box(grp, wArt, hArt, 0.3, matMat, 0, 0, 0.7);
        const art = tex(`art${hung}`, 256, (g, z) => prints[hung % prints.length]!(g, z));
        art.wrapS = art.wrapT = THREE.ClampToEdgeWrapping;
        const face = new THREE.Mesh(new THREE.PlaneGeometry(wArt - 4, hArt - 4), new THREE.MeshStandardMaterial({ map: art, roughness: 0.85 }));
        face.position.z = 0.88;
        face.receiveShadow = true;
        grp.add(face);
        plan.add(grp);
        hung++;
      }
      if (hung >= 2) break;
    }
  }

  /* ── Lights ── */
  const cx = bounds.x + bounds.w / 2;
  const cy = bounds.y + bounds.h / 2;
  const hemi = new THREE.HemisphereLight("#FFF5E4", "#2B2520", 1);
  scene.add(hemi);
  const fill = new THREE.PointLight("#FFC48A", 0, 12, 2);
  fill.position.set(cx * IN, (CEILING - 14) * IN, cy * IN);
  scene.add(fill);

  const sun = new THREE.DirectionalLight(C.sunDay, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 4;
  const ext = (span * 0.8 + 60) * IN;
  sun.shadow.camera.left = -ext;
  sun.shadow.camera.right = ext;
  sun.shadow.camera.top = ext;
  sun.shadow.camera.bottom = -ext;
  sun.shadow.camera.near = 0.1;
  sun.shadow.camera.far = 40;
  scene.add(sun, sun.target);

  let windowLight: THREE.RectAreaLight | null = null;
  if (windowInfo) {
    const { centre, n, d, o } = windowInfo;
    const out = { x: -n.x + d.x * 0.35, y: -n.y + d.y * 0.35 };
    sun.position.set((centre.x + out.x * 220) * IN, (55 + 220 * 0.62) * IN, (centre.y + out.y * 220) * IN);
    sun.target.position.set((centre.x - out.x * 90) * IN, 0, (centre.y - out.y * 90) * IN);
    windowLight = new THREE.RectAreaLight("#FFF0D8", 0, o.widthInches * IN, (HEAD - SILL) * IN);
    windowLight.position.set((centre.x + n.x * 2) * IN, ((SILL + HEAD) / 2) * IN, (centre.y + n.y * 2) * IN);
    windowLight.lookAt((centre.x + n.x * 100) * IN, ((SILL + HEAD) / 2 - 10) * IN, (centre.y + n.y * 100) * IN);
    scene.add(windowLight);
  } else {
    sun.position.set(cx * IN, 6, cy * IN);
    sun.target.position.set(cx * IN, 0, cy * IN);
  }
  sun.shadow.camera.updateProjectionMatrix();

  /* ── Day ↔ after hours ── */
  const DAY = {
    bg: new THREE.Color("#F5F2EB"),
    sky: new THREE.Color("#FFF6E6"),
    hemiSky: new THREE.Color("#FFF5E4"),
    hemiGround: new THREE.Color("#6B5A48"),
  };
  const NIGHT = {
    bg: new THREE.Color("#141311"),
    sky: new THREE.Color("#2E2620"),
    hemiSky: new THREE.Color("#4A3A2C"),
    hemiGround: new THREE.Color("#2B2520"),
  };
  const lampTotal = lamps.reduce((s, l) => s + l.power, 0);
  const bg = new THREE.Color();
  scene.background = bg;
  const setMix = (t: number) => {
    const day = 1 - t;
    mixColor(DAY.bg, NIGHT.bg, t, bg);
    mixColor(DAY.sky, NIGHT.sky, t, sky.color);
    mixColor(DAY.hemiSky, NIGHT.hemiSky, t, hemi.color);
    mixColor(DAY.hemiGround, NIGHT.hemiGround, t, hemi.groundColor);
    hemi.intensity = 2.3 * day + 0.32 * t;
    sun.intensity = 3.4 * day;
    if (windowLight) windowLight.intensity = 5 * day + 0.25 * t;
    fill.intensity = t * (lampTotal < 0.8 ? 6 : 1.6);
    for (const l of lamps) l.light.intensity = t * 7 * l.power;
    for (const m of glowMats) m.emissiveIntensity = 0.04 * day + 2.2 * t;
    for (const m of screenMats) m.emissiveIntensity = 0.55 * day + 1.1 * t;
  };
  setMix(0);

  /* ── Walking ── */
  const blockers = layout.placed.filter((p) => p.item.mount === "floor" || p.item.mount === "tuck").map((p) => p.box);
  const wallClear = (p: Pt) => {
    if (!pointInPolygon(p, outline)) return false;
    for (let i = 0; i < outline.length; i++) {
      if (pointSegmentDistance(p, outline[i]!, outline[(i + 1) % outline.length]!) < BODY_RADIUS) return false;
    }
    return true;
  };
  const canStand = (p: Pt, from?: Pt) => {
    if (!wallClear(p)) return false;
    for (const b of blockers) {
      // If you are already inside a piece (you started there), you may still walk out of it.
      if (pointInBox(p, b, 4) && !(from && pointInBox(from, b, 4))) return false;
    }
    return true;
  };

  // Start near the middle of the room, on open floor, facing the window.
  let area = 0;
  let gx = 0;
  let gy = 0;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!;
    const b = outline[(i + 1) % outline.length]!;
    const c = a.x * b.y - b.x * a.y;
    area += c;
    gx += (a.x + b.x) * c;
    gy += (a.y + b.y) * c;
  }
  const centroid = area !== 0 ? { x: gx / (3 * area), y: gy / (3 * area) } : { x: cx, y: cy };
  let start: Pt = centroid;
  if (!canStand(start)) {
    let best: { p: Pt; score: number } | null = null;
    for (let x = bounds.x; x <= bounds.x + bounds.w; x += 6) {
      for (let y = bounds.y; y <= bounds.y + bounds.h; y += 6) {
        const p = { x, y };
        if (!canStand(p)) continue;
        let wallD = Infinity;
        for (let i = 0; i < outline.length; i++) wallD = Math.min(wallD, pointSegmentDistance(p, outline[i]!, outline[(i + 1) % outline.length]!));
        const nearFurniture = blockers.some((b) => pointInBox(p, b, 14));
        const score = Math.min(wallD, 40) - Math.hypot(x - centroid.x, y - centroid.y) * 0.2 - (nearFurniture ? 12 : 0);
        if (!best || score > best.score) best = { p, score };
      }
    }
    start = best?.p ?? centroid;
  }
  const look = windowInfo?.centre ?? { x: cx, y: bounds.y };
  const yaw = Math.atan2(-(look.x - start.x), -(look.y - start.y));

  const dispose = () => {
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) mat.dispose();
      }
    });
    for (const t of textures) t.dispose();
    sun.shadow.map?.dispose();
  };

  const anchors = new Map<string, THREE.Vector3>();
  for (const p of layout.placed) {
    const group = pickables.find((o) => o.userData.itemId === p.item.id);
    if (!group) continue;
    const bb = new THREE.Box3().setFromObject(group);
    const c = bb.getCenter(new THREE.Vector3());
    anchors.set(p.item.id, new THREE.Vector3(c.x, p.item.category === "rug" ? bb.max.y + 0.05 : bb.min.y + (bb.max.y - bb.min.y) * 0.72, c.z));
  }

  return {
    scene,
    anchors,
    start: { x: start.x, y: start.y, yaw },
    canStand,
    pickables,
    setMix,
    exposureAt: (t) => 1.3 - 0.3 * t,
    dispose,
  };
}
