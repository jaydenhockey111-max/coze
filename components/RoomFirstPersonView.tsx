"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import * as THREE from "three";
import type { CatalogCategory, Style } from "@/data/catalog";
import { money } from "@/lib/format";
import { CEILING, EYE, IN, buildRoomScene, type LightMode } from "@/lib/room3d";
import { dimensionsOf } from "@/lib/roomItems";
import { framePoint, type Pt, type RoomLayout } from "@/lib/roomEngine";
import { LinkBadge } from "./LinkBadge";
import { MountChip } from "./MountChip";
import { useRoom } from "./RoomProvider";

/**
 * "Step Inside": a first-person walk through the drafted room.
 *
 * The room is extruded from the plan (curved walls included) to a 9 ft
 * ceiling and every placed piece is modelled where the plan puts it. The
 * viewer stands at 5′ 6″, looks with a drag (or pointer lock) and walks with
 * WASD, the arrow keys or the on-screen stick. Walls and floor-standing
 * furniture block the way. Whatever sits under the crosshair shows in a
 * card with its price and a shop link.
 *
 * This file and lib/room3d.ts are the only places three is imported, and the
 * Room Architect loads this one with next/dynamic (ssr: false) on demand.
 */

const EASE = [0.22, 1, 0.36, 1] as const;
const SPRING = { type: "spring", stiffness: 440, damping: 30 } as const;

/** Walking pace, inches per second (about 3 mph). */
const WALK = 54;
const TURN = 1.9;
const PITCH_LIMIT = 1.35;

/** What a piece the person already owns is called. */
const OWNED_LABEL_BY_CATEGORY: Partial<Record<CatalogCategory, string>> = {
  bed_sofa: "bed",
  desk: "desk",
  seating: "chair",
};

const CATEGORY_LABEL: Record<CatalogCategory, string> = {
  desk: "Desk",
  seating: "Seating",
  bed_sofa: "Bed or sofa",
  lighting: "Lighting",
  rug: "Rug",
  storage: "Storage",
  tech_decor: "Tech and decor",
};

const MOVE_KEYS = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "KeyQ",
  "KeyE",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ShiftLeft",
  "ShiftRight",
]);

type PresetKey = "door" | "desk" | "lounge" | "night";
/** A camera pose in plan inches and radians. */
interface Goal {
  x: number;
  y: number;
  yaw: number;
  pitch: number;
}

const PRESETS: { key: PresetKey; label: string; short: string }[] = [
  { key: "door", label: "Doorway Entrance", short: "Doorway" },
  { key: "desk", label: "Desk Corner", short: "Desk" },
  { key: "lounge", label: "Lounge View", short: "Lounge" },
  { key: "night", label: "After Hours 2700K", short: "2700K" },
];

interface Props {
  layout: RoomLayout;
  style: Style | "Any";
  onExit: () => void;
}

export function RoomFirstPersonView({ layout, style, onExit }: Props) {
  const room = useRoom();
  const reduce = useReducedMotion();
  const [mode, setMode] = useState<LightMode>(room.lighting === "night" ? "night" : "day");
  const [lookId, setLookId] = useState<string | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [locked, setLocked] = useState(false);
  const [coarse, setCoarse] = useState(false);
  const [moved, setMoved] = useState(false);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [preset, setPreset] = useState<PresetKey | null>(null);
  /** The gazed-at piece the person closed, so looking at it again does not reopen its card. */
  const [dismissedLook, setDismissedLook] = useState<string | null>(null);

  const hostRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const keys = useRef(new Set<string>());
  const stick = useRef({ x: 0, y: 0 });
  const view = useRef({ yaw: 0, pitch: 0, targetYaw: 0, targetPitch: 0 });
  const modeTarget = useRef(mode === "night" ? 1 : 0);
  const pickAt = useRef<((x: number, y: number) => string | null) | null>(null);
  const lookIdRef = useRef<string | null>(null);
  const hoverRef = useRef<string | null>(null);
  const hoverTimer = useRef(0);
  const pinEls = useRef(new Map<string, HTMLButtonElement>());
  const goal = useRef<Goal | null>(null);
  const presets = useRef<Record<PresetKey, Goal> | null>(null);
  const lockReleasedAt = useRef(0);
  const reduceRef = useRef(reduce);
  reduceRef.current = reduce;
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

  const placedIndex = new Map(layout.placed.map((p, i) => [p.item.id, i]));
  // Touch screens never open a card from the crosshair: a card there would pop up mid-drag.
  const gazeId = coarse || lookId === dismissedLook ? null : lookId;
  const shownId = pinnedId ?? hoverId ?? gazeId;
  const shown = shownId ? layout.placed.find((p) => p.item.id === shownId) : undefined;
  const shownIndex = shownId ? (placedIndex.get(shownId) ?? 0) : 0;

  useEffect(() => {
    modeTarget.current = mode === "night" ? 1 : 0;
  }, [mode]);

  useEffect(() => {
    if (lookId !== dismissedLook) setDismissedLook(null);
  }, [lookId, dismissedLook]);

  const closeCard = () => {
    window.clearTimeout(hoverTimer.current);
    hoverRef.current = null;
    setHoverId(null);
    setPinnedId(null);
    setDismissedLook(lookId);
  };

  // Coarse pointers get the thumbstick; fine pointers get key hints and pointer lock.
  useEffect(() => {
    const mq = window.matchMedia("(pointer: coarse)");
    const update = () => setCoarse(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // Modal: lock page scroll and start focus on the way out.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    backRef.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  /* ── Renderer, scene and the frame loop ── */
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    } catch {
      setFailed(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const canvas = renderer.domElement;
    canvas.setAttribute("data-room-3d", "");
    canvas.setAttribute("aria-hidden", "true");
    canvas.className = "block h-full w-full";
    host.appendChild(canvas);

    const built = buildRoomScene(layout, style, renderer.capabilities.getMaxAnisotropy());
    const camera = new THREE.PerspectiveCamera(68, 1, 0.05, 80);
    camera.rotation.order = "YXZ";

    const pos: Pt = { x: built.start.x, y: built.start.y };
    view.current = { yaw: built.start.yaw, pitch: -0.06, targetYaw: built.start.yaw, targetPitch: -0.06 };

    let W = 1;
    let H = 1;
    const resize = () => {
      const w = host.clientWidth || 1;
      const h = host.clientHeight || 1;
      W = w;
      H = h;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.fov = camera.aspect < 0.8 ? 78 : 66;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    const ray = new THREE.Raycaster();
    ray.far = 12;
    const ndc = new THREE.Vector2();
    const itemOf = (o: THREE.Object3D | null): string | null => {
      while (o) {
        if (typeof o.userData.itemId === "string") return o.userData.itemId;
        o = o.parent;
      }
      return null;
    };
    const pick = (x: number, y: number) => {
      ndc.set(x, y);
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObjects(built.pickables, true)[0];
      return hit ? itemOf(hit.object) : null;
    };
    pickAt.current = pick;

    /* Cinematic viewpoints, each snapped to open floor and aimed at what it shows. */
    const nearStand = (p: Pt): Pt => {
      if (built.canStand(p)) return p;
      for (let r = 6; r <= 90; r += 6) {
        for (let k = 0; k < 16; k++) {
          const a = (k / 16) * Math.PI * 2;
          const q = { x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r };
          if (built.canStand(q)) return q;
        }
      }
      return { x: built.start.x, y: built.start.y };
    };
    const aim = (from: Pt, to: Pt, toY: number): Goal => ({
      x: from.x,
      y: from.y,
      yaw: Math.atan2(-(to.x - from.x), -(to.y - from.y)),
      pitch: Math.max(-0.5, Math.min(0.3, Math.atan2(toY - EYE, Math.hypot(to.x - from.x, to.y - from.y)))),
    });
    const bounds = layout.bounds;
    const centre = { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
    const startGoal: Goal = { x: built.start.x, y: built.start.y, yaw: built.start.yaw, pitch: -0.06 };
    const doorway = (() => {
      const o = layout.openings.find((x) => x.kind === "door");
      const seg = o ? layout.segments.find((x) => x.id === o.wall) : undefined;
      if (!o || !seg || seg.curved) return startGoal;
      const at = nearStand(framePoint(seg, o.offsetInches + o.widthInches / 2, 26));
      return aim(at, centre, 44);
    })();
    const around = (kinds: string[], dx: number, dy: number): Goal | null => {
      const placed = layout.placed.find((p) => kinds.includes(p.item.category));
      if (!placed) return null;
      const b = placed.box;
      const ux = { x: Math.cos(b.a), y: Math.sin(b.a) };
      const uy = { x: -Math.sin(b.a), y: Math.cos(b.a) };
      const side = [1, -1]
        .map((sx) => ({ x: b.cx + ux.x * sx * dx + uy.x * dy, y: b.cy + ux.y * sx * dx + uy.y * dy }))
        .map((q) => (built.canStand(q) ? q : null))
        .find(Boolean);
      const at = side ?? nearStand({ x: b.cx + uy.x * dy, y: b.cy + uy.y * dy });
      return aim(at, { x: b.cx, y: b.cy }, 30);
    };
    presets.current = {
      door: doorway,
      desk: around(["desk"], 52 + 30, 46) ?? startGoal,
      lounge: around(["bed_sofa", "seating"], 20, 96) ?? startGoal,
      night: startGoal,
    };

    const pinV = new THREE.Vector3();
    const occDir = new THREE.Vector3();
    const occRay = new THREE.Raycaster();
    const hidden = new Map<string, boolean>();

    let raf = 0;
    let last = performance.now();
    let frame = 0;
    let mix = modeTarget.current;
    let intro = reduceRef.current ? 1 : 0;
    let bob = 0;
    built.setMix(mix);

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const v = view.current;
      const k = keys.current;

      let fwd = 0;
      let side = 0;
      let turn = 0;
      if (k.has("KeyW") || k.has("ArrowUp")) fwd += 1;
      if (k.has("KeyS") || k.has("ArrowDown")) fwd -= 1;
      if (k.has("KeyA")) side -= 1;
      if (k.has("KeyD")) side += 1;
      if (k.has("ArrowLeft") || k.has("KeyQ")) turn += 1;
      if (k.has("ArrowRight") || k.has("KeyE")) turn -= 1;
      fwd += -stick.current.y;
      side += stick.current.x;

      // Glide to a viewpoint; any walking or turning input takes the camera back.
      if (goal.current && (Math.abs(fwd) > 0.02 || Math.abs(side) > 0.02 || turn)) {
        goal.current = null;
        setPreset(null);
      }
      const gl = goal.current;
      if (gl) {
        const f = reduceRef.current ? 1 : 1 - Math.exp(-dt * 3.2);
        pos.x += (gl.x - pos.x) * f;
        pos.y += (gl.y - pos.y) * f;
        const dyaw = Math.atan2(Math.sin(gl.yaw - v.targetYaw), Math.cos(gl.yaw - v.targetYaw));
        v.targetYaw += dyaw * f;
        v.yaw = v.targetYaw;
        v.targetPitch += (gl.pitch - v.targetPitch) * f;
        v.pitch = v.targetPitch;
        if (Math.hypot(gl.x - pos.x, gl.y - pos.y) < 0.4 && Math.abs(dyaw) < 0.004) goal.current = null;
      }

      v.targetYaw += turn * TURN * dt;
      const ease = 1 - Math.exp(-dt * 16);
      if (!gl) {
        v.yaw += (v.targetYaw - v.yaw) * ease;
        v.pitch += (v.targetPitch - v.pitch) * ease;
      }

      const len = Math.hypot(fwd, side);
      if (len > 0.02) {
        const n = Math.min(1, len) / len;
        const speed = WALK * (k.has("ShiftLeft") || k.has("ShiftRight") ? 1.7 : 1) * dt;
        const fx = -Math.sin(v.yaw);
        const fy = -Math.cos(v.yaw);
        const rx = Math.cos(v.yaw);
        const ry = -Math.sin(v.yaw);
        const dx = (fwd * fx + side * rx) * n * speed;
        const dy = (fwd * fy + side * ry) * n * speed;
        const next = { x: pos.x + dx, y: pos.y + dy };
        if (built.canStand(next, pos)) {
          pos.x = next.x;
          pos.y = next.y;
        } else if (built.canStand({ x: pos.x + dx, y: pos.y }, pos)) {
          pos.x += dx;
        } else if (built.canStand({ x: pos.x, y: pos.y + dy }, pos)) {
          pos.y += dy;
        }
        if (!reduceRef.current) bob += dt * 9 * Math.min(1, len);
      }

      // Page-load settle: the eye drops from above head height to 5′ 6″ as the room lights up.
      if (intro < 1) intro = Math.min(1, intro + dt / 1.5);
      const settle = 1 - Math.pow(1 - intro, 3);
      const eye = EYE + (1 - settle) * 26 + Math.sin(bob) * 0.45;
      camera.position.set(pos.x * IN, Math.min(CEILING - 6, eye) * IN, pos.y * IN);
      camera.rotation.set(v.pitch - (1 - settle) * 0.3, v.yaw, 0);

      const target = modeTarget.current;
      if (Math.abs(mix - target) > 0.001) {
        mix += (target - mix) * (reduceRef.current ? 1 : 1 - Math.exp(-dt * 3.4));
        built.setMix(mix);
      }
      renderer.toneMappingExposure = built.exposureAt(mix);

      // Where you stand, in plan inches, for tests and debugging.
      if (frame % 30 === 0) host.dataset.eye = `${Math.round(pos.x)},${Math.round(pos.y)}`;
      if (frame++ % 4 === 0) {
        const id = pick(0, 0);
        if (id !== lookIdRef.current) {
          lookIdRef.current = id;
          setLookId(id);
        }
      }
      renderer.render(built.scene, camera);

      // Editorial tag pins: project each piece's anchor onto the screen.
      camera.updateMatrixWorld();
      const testOcclusion = frame % 6 === 0;
      for (const [id, el] of pinEls.current) {
        const a = built.anchors.get(id);
        if (!a) continue;
        pinV.copy(a).project(camera);
        const dist = camera.position.distanceTo(a);
        let on = pinV.z < 1 && Math.abs(pinV.x) < 1.04 && Math.abs(pinV.y) < 1.04 && dist < 10;
        if (on && testOcclusion) {
          occDir.copy(a).sub(camera.position).normalize();
          occRay.set(camera.position, occDir);
          occRay.far = dist;
          const hit = occRay.intersectObjects(built.pickables, true)[0];
          hidden.set(id, !!hit && itemOf(hit.object) !== id && hit.distance < dist - 0.12);
        }
        on = on && !hidden.get(id);
        el.style.visibility = on ? "visible" : "hidden";
        if (on) {
          const x = (pinV.x * 0.5 + 0.5) * W;
          const y = (-pinV.y * 0.5 + 0.5) * H;
          el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
          el.style.zIndex = String(Math.max(1, Math.round(1000 - dist * 100)));
          el.style.opacity = String(Math.max(0.55, Math.min(1, 1.35 - dist / 8)).toFixed(2));
        }
      }
    };
    raf = requestAnimationFrame(tick);
    setReady(true);

    const onLock = () => {
      const isLocked = document.pointerLockElement === canvas;
      if (!isLocked) lockReleasedAt.current = performance.now();
      setLocked(isLocked);
    };
    const onMouseMove = (e: MouseEvent) => {
      if (document.pointerLockElement !== canvas) return;
      const v = view.current;
      goal.current = null;
      v.targetYaw -= e.movementX * 0.0022;
      v.targetPitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, v.targetPitch - e.movementY * 0.0022));
    };
    document.addEventListener("pointerlockchange", onLock);
    document.addEventListener("mousemove", onMouseMove);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener("pointerlockchange", onLock);
      document.removeEventListener("mousemove", onMouseMove);
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      pickAt.current = null;
      built.dispose();
      renderer.dispose();
      canvas.remove();
    };
    // The view is built once per visit; the plan cannot change while you are inside it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── Keyboard ── */
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Escape first releases pointer lock; only a fresh press leaves the room.
        if (document.pointerLockElement || performance.now() - lockReleasedAt.current < 400) return;
        e.preventDefault();
        onExitRef.current();
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      if (!MOVE_KEYS.has(e.code) || e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      keys.current.add(e.code);
      if (!e.code.startsWith("Shift")) setMoved(true);
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.code);
    const clear = () => keys.current.clear();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
    };
  }, []);

  /* ── Drag to look (mouse, pen and touch alike) ── */
  const drag = useRef<{ id: number; x: number; y: number; sx: number; sy: number; t: number; touch: boolean } | null>(null);

  const showHover = (id: string) => {
    window.clearTimeout(hoverTimer.current);
    hoverRef.current = id;
    setHoverId(id);
  };
  const hideHoverSoon = () => {
    window.clearTimeout(hoverTimer.current);
    hoverRef.current = null;
    // A short grace lets the pointer travel from a pin into its card.
    hoverTimer.current = window.setTimeout(() => setHoverId(null), 280);
  };
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    goal.current = null;
    setPreset(null);
    if (drag.current || (e.pointerType === "mouse" && e.button !== 0)) return;
    if (document.pointerLockElement) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), touch: e.pointerType !== "mouse" };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d && e.pointerType === "mouse" && pickAt.current) {
      // Hovering a piece of furniture opens its product card.
      const r = e.currentTarget.getBoundingClientRect();
      const id = pickAt.current(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
      if (id) {
        if (id !== hoverRef.current) showHover(id);
      } else if (hoverRef.current) hideHoverSoon();
      return;
    }
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    d.x = e.clientX;
    d.y = e.clientY;
    // Mouse drags the camera; touch drags the world, as in a panorama.
    const s = d.touch ? -0.0058 : 0.0042;
    const v = view.current;
    v.targetYaw += dx * s;
    v.targetPitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, v.targetPitch + dy * s));
    if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 8) setMoved(true);
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    const tap = Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 8 && performance.now() - d.t < 400;
    if (tap && pickAt.current) {
      // A tap or click on a piece pins its card; a tap on bare wall or floor lets it go.
      const r = e.currentTarget.getBoundingClientRect();
      const id = pickAt.current(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
      setPinnedId(id);
    }
  };

  const lockMouse = () => {
    const c = hostRef.current?.querySelector("canvas");
    if (!c) return;
    try {
      const p = c.requestPointerLock() as unknown;
      if (p instanceof Promise) p.catch(() => undefined);
    } catch {
      // Pointer lock is optional; drag-to-look keeps working.
    }
  };

  const goTo = (key: PresetKey) => {
    const g = presets.current?.[key];
    if (!g) return;
    setPreset(key);
    if (key === "night") setMode("night");
    goal.current = { ...g };
    setMoved(true);
  };

  const onStick = useCallback((x: number, y: number) => {
    stick.current = { x, y };
    if (x || y) setMoved(true);
  }, []);

  const area = Math.round(layout.areaInches / 144);

  // Portalled to <body> so the view sits above the site header, outside main's stacking context.
  return createPortal(
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Step inside your room, first-person view"
      data-first-person
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduce ? 0 : 0.5, ease: EASE }}
      className="fixed inset-0 z-[100] overflow-hidden bg-canvas text-ink"
    >
      {/* The 3D view. touch-none keeps the page still while you look around. */}
      <div
        ref={hostRef}
        className={`absolute inset-0 touch-none select-none ${locked ? "cursor-none" : hoverId ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      />

      {failed && (
        <div className="absolute inset-0 grid place-items-center bg-canvas px-6">
          <div className="max-w-[40ch] text-center">
            <p className="font-serif text-[clamp(2rem,6vw,3.2rem)] leading-[0.95] tracking-[-0.03em]">
              This browser can&rsquo;t draw <em className="italic">the room in 3D</em>
            </p>
            <p className="mt-4 text-[14px] leading-[1.65] text-muted">
              WebGL is switched off or unavailable here. Your plan is unchanged, so head back to the blueprint and keep drafting.
            </p>
          </div>
        </div>
      )}

      {/* Loading veil: a sheet of paper that lifts once the first frame is drawn. */}
      <AnimatePresence>
        {!ready && !failed && (
          <motion.div
            key="veil"
            className="absolute inset-0 grid place-items-center bg-canvas"
            exit={{ opacity: 0 }}
            transition={{ duration: 0.6, ease: EASE }}
          >
            <p className="font-mono text-[12px] text-muted">Raising the walls to 9′ 0″…</p>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Editorial tag pins, floated over each piece by the frame loop. */}
      {!failed && (
        <div className="pointer-events-none absolute inset-0 isolate overflow-hidden">
          {layout.placed.map((p) => {
            const on = shownId === p.item.id;
            const saved = room.isSaved(p.item.id);
            return (
              <button
                key={p.item.id}
                ref={(el) => {
                  if (el) pinEls.current.set(p.item.id, el);
                  else pinEls.current.delete(p.item.id);
                }}
                type="button"
                data-first-person-pin={p.item.id}
                aria-label={p.owned ? `Your ${OWNED_LABEL_BY_CATEGORY[p.item.category] ?? "piece"}, already owned` : `${p.item.brand} ${p.item.name}, ${money(p.item.price)}`}
                aria-expanded={pinnedId === p.item.id}
                onClick={() => setPinnedId((cur) => (cur === p.item.id ? null : p.item.id))}
                onPointerEnter={() => showHover(p.item.id)}
                onPointerLeave={hideHoverSoon}
                onFocus={() => showHover(p.item.id)}
                onBlur={hideHoverSoon}
                className="pointer-events-auto invisible absolute top-0 left-0 flex flex-col items-center will-change-transform"
              >
                <span
                  className={`flex items-center gap-1.5 rounded-[2px] border bg-paper px-2 py-[5px] font-mono text-[10.5px] leading-none text-receipt-ink shadow-[0_6px_16px_-8px_rgba(20,19,17,0.55)] transition-[border-color,box-shadow] duration-200 ${
                    on ? "border-accent shadow-[0_0_0_1px_var(--accent)]" : "border-receipt-ink"
                  }`}
                >
                  <span aria-hidden className="grid size-[9px] shrink-0 place-items-center rounded-full bg-accent text-[7px] text-paper">
                    {saved ? "✓" : ""}
                  </span>
                  <span className="max-w-[15ch] truncate font-sans text-[11px] font-medium max-sm:hidden">
                    {p.owned ? `Your ${OWNED_LABEL_BY_CATEGORY[p.item.category] ?? "piece"}` : p.item.name}
                  </span>
                  <span className="tabular-nums">{p.owned ? "$0" : money(p.item.price)}</span>
                </span>
                <span aria-hidden className="h-3 w-px bg-receipt-ink" />
                <span aria-hidden className="size-[7px] rounded-full bg-accent ring-2 ring-paper" />
              </button>
            );
          })}
        </div>
      )}

      {/* Crosshair */}
      {!failed && (
        <div aria-hidden className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
          <motion.span
            className="block rounded-full border"
            initial={false}
            animate={{
              width: shown ? 26 : 10,
              height: shown ? 26 : 10,
              borderColor: shown ? "var(--accent)" : "rgba(245,242,235,0.9)",
              backgroundColor: shown ? "rgba(217,93,57,0.12)" : "rgba(24,23,21,0.35)",
            }}
            transition={SPRING}
          />
        </div>
      )}

      {/* Top bar */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-wrap items-start justify-between gap-2 p-3 sm:p-5">
        <motion.button
          ref={backRef}
          type="button"
          onClick={onExit}
          whileTap={{ scale: 0.96 }}
          data-exit-first-person
          className="pointer-events-auto flex h-11 items-center gap-2 rounded-full border border-glass-edge bg-glass px-4 text-[13.5px] font-semibold backdrop-blur-xl transition-colors duration-200 hover:border-ink"
        >
          <span aria-hidden>←</span> Back to 2D Blueprint
        </motion.button>

        <p className="pointer-events-none hidden self-center font-mono text-[11px] text-muted tabular-nums lg:block">
          {area} sq ft · 9′ 0″ ceiling · eye level 5′ 6″ · {layout.placed.length} pieces
        </p>

        <div
          role="radiogroup"
          aria-label="Lighting"
          className="pointer-events-auto flex h-11 items-center rounded-full border border-glass-edge bg-glass p-1 backdrop-blur-xl"
        >
          {(
            [
              { value: "day", label: "Daylight", short: "Daylight" },
              { value: "night", label: "2700K After Hours", short: "2700K" },
            ] as const
          ).map((o) => {
            const on = mode === o.value;
            return (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={o.label}
                onClick={() => setMode(o.value)}
                className={`relative h-9 rounded-full px-3.5 text-[12.5px] font-medium transition-colors duration-300 ${
                  on ? "text-canvas" : "text-muted hover:text-ink"
                }`}
              >
                {on && (
                  <motion.span
                    layoutId="fp-light"
                    className="absolute inset-0 rounded-full bg-ink"
                    transition={{ type: "spring", stiffness: 480, damping: 32 }}
                  />
                )}
                <span className="relative flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className={`size-1.5 rounded-full ${o.value === "night" ? "bg-accent" : "bg-current"} ${on ? "" : "opacity-60"}`}
                  />
                  <span className="sm:hidden">{o.short}</span>
                  <span className="max-sm:hidden">{o.label}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Editorial product preview: the piece you hover, tap or look at. */}
      {/* On a phone it docks as a compact bottom sheet, so the canvas above it stays free to drag. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center sm:bottom-[76px] sm:px-3">
        <AnimatePresence mode="wait">
          {shown && (
            <motion.div
              key={shown.item.id}
              data-first-person-card={shown.item.id}
              initial={{ opacity: 0, y: 14, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, transition: { duration: 0.15 } }}
              transition={SPRING}
              onPointerEnter={() => window.clearTimeout(hoverTimer.current)}
              onPointerLeave={hideHoverSoon}
              data-first-person-sheet
              className="pointer-events-auto relative flex w-full max-w-[460px] gap-3 rounded-t-[14px] border border-b-0 border-glass-edge bg-glass p-3 pb-[max(12px,env(safe-area-inset-bottom))] shadow-[var(--shadow-lift)] backdrop-blur-xl sm:gap-4 sm:rounded-[4px] sm:border-b sm:p-4"
            >
              <div className="relative size-[64px] shrink-0 overflow-hidden rounded-[2px] border border-line bg-surface sm:size-[132px]">
                {shown.owned ? (
                  <span aria-hidden className="grid size-full place-items-center border border-dashed border-ink font-serif text-[18px] italic sm:text-[26px]">
                    {OWNED_LABEL_BY_CATEGORY[shown.item.category] ?? "own"}
                  </span>
                ) : (
                  <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={shown.item.imageUrl}
                    alt={`${shown.item.brand} ${shown.item.name}`}
                    width={264}
                    height={264}
                    loading="eager"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    data-first-person-photo
                    className="size-full object-cover"
                  />
                  </>
                )}
                <span aria-hidden className="photo-tint pointer-events-none absolute inset-0" />
              </div>
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex items-baseline justify-between gap-2 font-mono text-[10.5px] text-muted tabular-nums">
                  <span className="truncate">
                    {String(shownIndex + 1).padStart(2, "0")} · {shown.owned ? "Already own" : shown.item.brand} · {CATEGORY_LABEL[shown.item.category]}
                  </span>
                  <button
                    type="button"
                    data-close-card
                    onClick={closeCard}
                    aria-label="Close product card"
                    className={`-mt-2.5 -mr-2 size-11 shrink-0 place-items-center text-[20px] text-ink sm:-mt-1 sm:-mr-1 sm:size-8 sm:text-[15px] sm:text-muted sm:hover:text-ink ${
                      pinnedId === shown.item.id ? "grid" : "grid sm:hidden"
                    }`}
                  >
                    ×
                  </button>
                </div>
                <p className="-mt-1 truncate font-serif text-[clamp(1.2rem,4.2vw,1.85rem)] leading-[1] tracking-[-0.02em] sm:mt-1 sm:whitespace-normal">
                  {shown.owned ? `Your ${OWNED_LABEL_BY_CATEGORY[shown.item.category] ?? "piece"}` : shown.item.name}
                </p>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[15px] tracking-[-0.02em] tabular-nums sm:mt-1.5">
                  {shown.owned ? "$0" : money(shown.item.price)}
                  <span className="text-[11px] tracking-normal text-muted">{dimensionsOf(shown.item)}</span>
                  {shown.owned ? (
                    <span className="inline-flex h-[18px] items-center rounded-full border border-ink px-2 text-[10.5px] leading-none tracking-normal">
                      Already own
                    </span>
                  ) : (
                    <>
                      <MountChip item={shown.item} />
                      <LinkBadge href={shown.item.affiliateUrl} className="max-sm:hidden" />
                    </>
                  )}
                </p>
                <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-[1.5] text-muted max-sm:hidden">{shown.item.materialNote}</p>
                {!shown.owned && (
                <div className="mt-auto flex gap-2 pt-2 sm:flex-wrap sm:pt-2.5">
                  <button
                    type="button"
                    onClick={() => room.toggleSaved(shown.item.id)}
                    aria-pressed={room.isSaved(shown.item.id)}
                    className={`h-11 flex-1 rounded-full px-3 text-[12.5px] font-semibold whitespace-nowrap transition-colors duration-200 ${
                      room.isSaved(shown.item.id) ? "border border-accent text-accent" : "bg-accent text-[#F5F2EB] hover:brightness-110"
                    }`}
                  >
                    {room.isSaved(shown.item.id) ? "✓ In My Room" : "+ Add to My Room"}
                  </button>
                  <a
                    href={shown.item.affiliateUrl}
                    target="_blank"
                    rel="noopener noreferrer sponsored"
                    aria-label={`Search Amazon for ${shown.item.brand} ${shown.item.name}, opens in a new tab`}
                    className="grid h-11 shrink-0 place-items-center rounded-full border border-ink px-3.5 text-[12.5px] font-semibold transition-colors duration-200 hover:bg-ink hover:text-canvas"
                  >
                    <span className="sm:hidden">Shop ↗</span>
                    <span className="max-sm:hidden">Search Amazon ↗</span>
                  </a>
                </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Camera presets. */}
      {!failed && (
        <div
          role="group"
          aria-label="Camera viewpoints"
          className={`pointer-events-none absolute inset-x-0 flex justify-center px-3 transition-[bottom] duration-300 sm:bottom-5 ${
            shown
              ? "max-sm:hidden sm:bottom-5"
              : "bottom-[calc(max(20px,env(safe-area-inset-bottom))+128px)]"
          }`}
        >
          <div className="pointer-events-auto flex gap-1.5 rounded-full border border-glass-edge bg-glass p-1 backdrop-blur-xl">
            {PRESETS.map((o) => {
              const on = preset === o.key;
              return (
                <button
                  key={o.key}
                  type="button"
                  data-camera-preset={o.key}
                  aria-pressed={on}
                  aria-label={o.label}
                  onClick={() => goTo(o.key)}
                  className={`relative h-9 shrink-0 rounded-full px-3 sm:px-3.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-300 ${
                    on ? "text-canvas" : "text-muted hover:text-ink"
                  }`}
                >
                  {on && (
                    <motion.span
                      layoutId="fp-preset"
                      className="absolute inset-0 rounded-full bg-ink"
                      transition={{ type: "spring", stiffness: 480, damping: 32 }}
                    />
                  )}
                  <span className="relative sm:hidden">{o.short}</span>
                  <span className="relative max-sm:hidden">{o.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Controls: a stick on touch screens, key hints and pointer lock on desktop. */}
      {!failed &&
        (coarse ? (
          <>
            <div
              className={`absolute left-5 transition-[bottom] duration-300 ${
                shown ? "bottom-[calc(max(20px,env(safe-area-inset-bottom))+156px)]" : "bottom-[max(20px,env(safe-area-inset-bottom))]"
              }`}
            >
              <Thumbstick onChange={onStick} />
            </div>
            <AnimatePresence>
              {!moved && !shown && (
                <motion.p
                  key="touch-hint"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="pointer-events-none absolute right-4 bottom-[max(28px,env(safe-area-inset-bottom))] max-w-[20ch] rounded-[4px] border border-glass-edge bg-glass px-3 py-2 text-right font-mono text-[11px] leading-[1.5] text-ink backdrop-blur-xl"
                >
                  Drag to look around. Use the stick to walk.
                </motion.p>
              )}
            </AnimatePresence>
          </>
        ) : (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 hidden items-end justify-between gap-4 p-5 sm:flex">
            <span aria-hidden className="2xl:hidden" />
            <p className="hidden rounded-full border border-glass-edge bg-glass px-4 py-2.5 font-mono text-[11px] text-muted backdrop-blur-xl 2xl:block">
              <span className="text-ink">W A S D</span> or <span className="text-ink">↑ ↓</span> walk ·{" "}
              <span className="text-ink">← →</span> turn · drag to look · <span className="text-ink">Esc</span> exits
            </p>
            <button
              type="button"
              onClick={lockMouse}
              className="pointer-events-auto h-11 rounded-full border border-glass-edge bg-glass px-4 text-[12.5px] font-medium backdrop-blur-xl transition-colors duration-200 hover:border-ink"
            >
              {locked ? "Mouse look on · Esc to release" : "Lock mouse look"}
            </button>
          </div>
        ))}

      <p className="sr-only" aria-live="polite">
        {shown ? (shown.owned ? `Your ${OWNED_LABEL_BY_CATEGORY[shown.item.category] ?? "piece"}, already owned` : `${shown.item.brand} ${shown.item.name}, ${money(shown.item.price)}`) : ""}
      </p>
    </motion.div>,
    document.body,
  );
}

/** An on-screen stick: push it up to walk forward, sideways to step. Springs back when let go. */
function Thumbstick({ onChange }: { onChange: (x: number, y: number) => void }) {
  const knob = useRef<HTMLSpanElement>(null);
  const active = useRef<number | null>(null);
  const R = 40;

  const set = (x: number, y: number, animate: boolean) => {
    const k = knob.current;
    if (k) {
      k.style.transition = animate ? "transform 260ms cubic-bezier(0.22,1,0.36,1)" : "none";
      k.style.transform = `translate(${x * R}px, ${y * R}px)`;
    }
    onChange(x, y);
  };
  const fromEvent = (e: ReactPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    let x = (e.clientX - (r.left + r.width / 2)) / R;
    let y = (e.clientY - (r.top + r.height / 2)) / R;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    return { x, y };
  };

  return (
    <div
      role="group"
      aria-label="Walk: push the stick to move"
      data-thumbstick
      className="relative grid size-[112px] touch-none place-items-center rounded-full border border-glass-edge bg-glass backdrop-blur-xl"
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        active.current = e.pointerId;
        const p = fromEvent(e);
        set(p.x, p.y, false);
      }}
      onPointerMove={(e) => {
        if (active.current !== e.pointerId) return;
        const p = fromEvent(e);
        set(p.x, p.y, false);
      }}
      onPointerUp={(e) => {
        if (active.current !== e.pointerId) return;
        active.current = null;
        set(0, 0, true);
      }}
      onPointerCancel={(e) => {
        if (active.current !== e.pointerId) return;
        active.current = null;
        set(0, 0, true);
      }}
    >
      <span aria-hidden className="pointer-events-none absolute inset-3 rounded-full border border-dashed border-line" />
      <span aria-hidden className="pointer-events-none absolute top-2 font-mono text-[9px] text-muted">
        walk
      </span>
      <span ref={knob} aria-hidden className="pointer-events-none size-11 rounded-full bg-ink shadow-[0_4px_14px_rgba(24,23,21,0.35)]">
        <span className="m-auto mt-[17px] block size-2.5 rounded-full bg-accent" />
      </span>
    </div>
  );
}

export default RoomFirstPersonView;
