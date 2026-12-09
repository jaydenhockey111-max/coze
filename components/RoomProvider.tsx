"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { PLAN_PARAM, hasPlanParam, planUrl, readPlanFromSearch, type RoomPlan } from "@/lib/planUrl";
import { isRoomItemId } from "@/lib/roomItems";

export type Lighting = "morning" | "night";

interface RoomState {
  saved: string[];
  checked: string[];
  lighting: Lighting;
  drawerOpen: boolean;
  /** Last item added, used to bump the header counter. */
  lastAdded: string | null;
  isSaved: (id: string) => boolean;
  toggleSaved: (id: string) => void;
  add: (id: string) => void;
  /** Adds several ids at once, keeping their order. */
  addMany: (ids: string[]) => void;
  /** Swaps one saved id for another in place (budget optimizer). */
  replace: (from: string, to: string) => void;
  remove: (id: string) => void;
  toggleChecked: (id: string) => void;
  clear: () => void;
  setLighting: (l: Lighting) => void;
  setDrawerOpen: (open: boolean) => void;
  shareUrl: () => string;
  /** A valid ?plan= link opened on this visit. Takes precedence over the saved room until reset. */
  sharedPlan: RoomPlan | null;
  /** Leaves the shared plan and returns to the saved room and lighting. */
  exitSharedPlan: () => void;
  /** The Room Architect reports its live plan here, so any share button can copy it. */
  registerPlan: (plan: RoomPlan | null) => void;
  /** `origin + pathname + ?plan=…` for the live plan, or null before the architect has one. */
  planLink: () => string | null;
}

const RoomContext = createContext<RoomState | null>(null);

const STORAGE_KEY = "talo.room.v1";
/** Keys from before the TALO rebrand. Their saved rooms move to STORAGE_KEY on first load, then the old key goes. */
const LEGACY_KEYS = ["coze.room.v1", "coze_room_v1", "coze.room", "coze_room"] as const;

/** Reads the current room, or the first legacy one, and rewrites it under the new key. */
function readStoredRoom(): string | null {
  const current = window.localStorage.getItem(STORAGE_KEY);
  if (current) {
    LEGACY_KEYS.forEach((k) => window.localStorage.removeItem(k));
    return current;
  }
  for (const key of LEGACY_KEYS) {
    const old = window.localStorage.getItem(key);
    if (!old) continue;
    try {
      JSON.parse(old);
    } catch {
      continue;
    }
    window.localStorage.setItem(STORAGE_KEY, old);
    LEGACY_KEYS.forEach((k) => window.localStorage.removeItem(k));
    return old;
  }
  return null;
}

function validIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  return ids.filter((id): id is string => typeof id === "string" && isRoomItemId(id));
}

export function RoomProvider({ children }: { children: ReactNode }) {
  const [saved, setSaved] = useState<string[]>([]);
  const [checked, setChecked] = useState<string[]>([]);
  const [lighting, setLightingState] = useState<Lighting>("morning");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [lastAdded, setLastAdded] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [sharedPlan, setSharedPlan] = useState<RoomPlan | null>(null);
  /** Lighting from the saved room, kept while a shared plan borrows the lighting for one visit. */
  const [storedLighting, setStoredLighting] = useState<Lighting>("morning");
  const planRef = useRef<RoomPlan | null>(null);

  // Hydrate from localStorage, then merge any ?room= share link.
  useEffect(() => {
    let nextSaved: string[] = [];
    let nextChecked: string[] = [];
    let nextLighting: Lighting = "morning";
    try {
      const raw = readStoredRoom();
      if (raw) {
        const parsed = JSON.parse(raw) as { saved?: unknown; checked?: unknown; lighting?: unknown };
        nextSaved = validIds(parsed.saved);
        nextChecked = validIds(parsed.checked);
        if (parsed.lighting === "night" || parsed.lighting === "morning") {
          nextLighting = parsed.lighting;
        }
      }
    } catch {
      // Corrupt storage: start fresh.
    }

    setStoredLighting(nextLighting);
    setLightingState(nextLighting);

    // ?plan= wins for this visit. A broken one is dropped quietly and the saved room opens.
    const plan = readPlanFromSearch(window.location.search);
    if (plan) {
      setSharedPlan(plan);
      setLightingState(plan.lighting);
    }
    const params = new URLSearchParams(window.location.search);
    if (!plan && hasPlanParam(window.location.search)) {
      params.delete(PLAN_PARAM);
      const qs = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
    }
    const shared = validIds(params.get("room")?.split(",") ?? []);
    if (shared.length) {
      nextSaved = Array.from(new Set([...nextSaved, ...shared]));
      setDrawerOpen(true);
      params.delete("room");
      const qs = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
    }

    setSaved(nextSaved);
    setChecked(nextChecked.filter((id) => nextSaved.includes(id)));
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    // A shared plan borrows its lighting for the visit only: the saved room keeps its own.
    const persistedLighting = sharedPlan ? storedLighting : lighting;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ saved, checked, lighting: persistedLighting }));
  }, [saved, checked, lighting, hydrated, sharedPlan, storedLighting]);

  // Before hydration the inline script in layout.tsx owns data-light.
  useEffect(() => {
    if (hydrated) document.documentElement.dataset.light = lighting;
  }, [lighting, hydrated]);

  const add = useCallback((id: string) => {
    setSaved((s) => (s.includes(id) ? s : [...s, id]));
    setLastAdded(id);
  }, []);

  const addMany = useCallback((ids: string[]) => {
    const valid = ids.filter(isRoomItemId);
    if (!valid.length) return;
    setSaved((s) => [...s, ...valid.filter((id, i) => !s.includes(id) && valid.indexOf(id) === i)]);
    setLastAdded(valid.join(","));
  }, []);

  const replace = useCallback((from: string, to: string) => {
    if (!isRoomItemId(to)) return;
    setSaved((s) => {
      if (!s.includes(from)) return s;
      const next = s.map((x) => (x === from ? to : x));
      return next.filter((x, i) => next.indexOf(x) === i);
    });
    setChecked((c) => c.filter((x) => x !== from));
  }, []);

  const remove = useCallback((id: string) => {
    setSaved((s) => s.filter((x) => x !== id));
    setChecked((c) => c.filter((x) => x !== id));
  }, []);

  const exitSharedPlan = useCallback(() => {
    setSharedPlan(null);
    setLightingState(storedLighting);
    const params = new URLSearchParams(window.location.search);
    params.delete(PLAN_PARAM);
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
  }, [storedLighting]);

  const registerPlan = useCallback((plan: RoomPlan | null) => {
    planRef.current = plan;
  }, []);

  const value = useMemo<RoomState>(
    () => ({
      saved,
      checked,
      lighting,
      drawerOpen,
      lastAdded,
      isSaved: (id) => saved.includes(id),
      toggleSaved: (id) => (saved.includes(id) ? remove(id) : add(id)),
      add,
      addMany,
      replace,
      remove,
      toggleChecked: (id) =>
        setChecked((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id])),
      clear: () => {
        setSaved([]);
        setChecked([]);
      },
      setLighting: setLightingState,
      setDrawerOpen,
      shareUrl: () => {
        const url = new URL(window.location.href);
        url.hash = "";
        url.search = "";
        if (saved.length) url.searchParams.set("room", saved.join(","));
        return url.toString();
      },
      sharedPlan,
      exitSharedPlan,
      registerPlan,
      planLink: () => (planRef.current ? planUrl(planRef.current) : null),
    }),
    [saved, checked, lighting, drawerOpen, lastAdded, add, addMany, replace, remove, sharedPlan, exitSharedPlan, registerPlan],
  );

  return <RoomContext.Provider value={value}>{children}</RoomContext.Provider>;
}

export function useRoom() {
  const ctx = useContext(RoomContext);
  if (!ctx) throw new Error("useRoom must be used inside <RoomProvider>");
  return ctx;
}
