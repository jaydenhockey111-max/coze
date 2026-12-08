"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import * as THREE from "three";
import type { CatalogCategory, Style } from "@/data/catalog";
import { money } from "@/lib/format";
import { CEILING, EYE, IN, buildRoomScene, type LightMode } from "@/lib/room3d";
import type { Pt, RoomLayout } from "@/lib/roomEngine";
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

  const hostRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const keys = useRef(new Set<string>());
  const stick = useRef({ x: 0, y: 0 });
  const view = useRef({ yaw: 0, pitch: 0, targetYaw: 0, targetPitch: 0 });
  const modeTarget = useRef(mode === "night" ? 1 : 0);
  const pickAt = useRef<((x: number, y: number) => string | null) | null>(null);
  const lookIdRef = useRef<string | null>(null);
  const lockReleasedAt = useRef(0);
  const reduceRef = useRef(reduce);
  reduceRef.current = reduce;
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

  const placedIndex = new Map(layout.placed.map((p, i) => [p.item.id, i]));
  const shownId = pinnedId ?? lookId;
  const shown = shownId ? layout.placed.find((p) => p.item.id === shownId) : undefined;
  const shownIndex = shownId ? (placedIndex.get(shownId) ?? 0) : 0;

  useEffect(() => {
    modeTarget.current = mode === "night" ? 1 : 0;
  }, [mode]);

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

    const resize = () => {
      const w = host.clientWidth || 1;
      const h = host.clientHeight || 1;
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

      v.targetYaw += turn * TURN * dt;
      const ease = 1 - Math.exp(-dt * 16);
      v.yaw += (v.targetYaw - v.yaw) * ease;
      v.pitch += (v.targetPitch - v.pitch) * ease;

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

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current || (e.pointerType === "mouse" && e.button !== 0)) return;
    if (document.pointerLockElement) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), touch: e.pointerType !== "mouse" };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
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
        className={`absolute inset-0 touch-none select-none ${locked ? "cursor-none" : "cursor-grab active:cursor-grabbing"}`}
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

      {/* The piece under the crosshair (or the one you tapped). */}
      <div className="pointer-events-none absolute inset-x-0 top-[68px] flex justify-center px-3 sm:top-auto sm:bottom-6">
        <AnimatePresence mode="wait">
          {shown && (
            <motion.div
              key={shown.item.id}
              data-first-person-card={shown.item.id}
              initial={{ opacity: 0, y: 14, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, transition: { duration: 0.15 } }}
              transition={SPRING}
              className="pointer-events-auto w-full max-w-[420px] rounded-[4px] border border-glass-edge bg-glass p-4 shadow-[var(--shadow-lift)] backdrop-blur-xl sm:p-5"
            >
              <div className="flex items-baseline justify-between gap-3 font-mono text-[11px] text-muted tabular-nums">
                <span className="truncate">
                  {String(shownIndex + 1).padStart(2, "0")} · {shown.item.brand} · {CATEGORY_LABEL[shown.item.category]}
                </span>
                <span>
                  {shown.item.widthInches}″ × {shown.item.depthInches}″
                </span>
              </div>
              <div className="mt-2 flex items-end justify-between gap-4">
                <p className="min-w-0 font-serif text-[clamp(1.5rem,4.5vw,2rem)] leading-[0.98] tracking-[-0.02em]">{shown.item.name}</p>
                <p className="shrink-0 font-mono text-[17px] tracking-[-0.02em] tabular-nums">{money(shown.item.price)}</p>
              </div>
              <p className="mt-2 line-clamp-2 text-[13px] leading-[1.55] text-muted max-sm:hidden">{shown.item.materialNote}</p>
              <div className="mt-3.5 flex gap-2">
                <button
                  type="button"
                  onClick={() => room.toggleSaved(shown.item.id)}
                  aria-pressed={room.isSaved(shown.item.id)}
                  className={`h-11 flex-1 rounded-full px-4 text-[13px] font-semibold transition-colors duration-200 ${
                    room.isSaved(shown.item.id) ? "border border-accent text-accent" : "bg-accent text-[#F5F2EB] hover:brightness-110"
                  }`}
                >
                  {room.isSaved(shown.item.id) ? "✓ In My Room — remove" : "+ Add to My Room"}
                </button>
                <a
                  href={shown.item.affiliateUrl}
                  target="_blank"
                  rel="noopener noreferrer sponsored"
                  aria-label={`Shop ${shown.item.brand} ${shown.item.name}, opens in a new tab`}
                  className="grid h-11 shrink-0 place-items-center rounded-full border border-ink px-4 text-[13px] font-semibold transition-colors duration-200 hover:bg-ink hover:text-canvas"
                >
                  Shop at {shown.item.brand} ↗
                </a>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Controls: a stick on touch screens, key hints and pointer lock on desktop. */}
      {!failed &&
        (coarse ? (
          <>
            <div className="absolute bottom-[max(20px,env(safe-area-inset-bottom))] left-5">
              <Thumbstick onChange={onStick} />
            </div>
            <AnimatePresence>
              {!moved && (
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
            <p className="rounded-full border border-glass-edge bg-glass px-4 py-2.5 font-mono text-[11px] text-muted backdrop-blur-xl">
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
        {shown ? `${shown.item.brand} ${shown.item.name}, ${money(shown.item.price)}` : ""}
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
