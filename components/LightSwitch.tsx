"use client";

import { motion } from "framer-motion";
import { useRoom } from "./RoomProvider";

const STATES = [
  { value: "morning", icon: "☀", time: "10:00", meridiem: "AM" },
  { value: "night", icon: "☾", time: "9:30", meridiem: "PM" },
] as const;

/**
 * Two-state pill: "☀ 10:00 AM" (daylight) ↔ "☾ 9:30 PM" (after hours, 2700K lamps).
 * One switch, two visible labels; the ink thumb slides under the active one.
 */
export function LightSwitch() {
  const { lighting, setLighting } = useRoom();
  const night = lighting === "night";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={night}
      aria-label={night ? "9:30 PM After-Hours lighting. Switch to 10:00 AM Daylight" : "10:00 AM Daylight lighting. Switch to 9:30 PM After-Hours"}
      onClick={() => setLighting(night ? "morning" : "night")}
      data-light-switch
      className="relative grid h-11 grid-cols-[repeat(2,minmax(54px,1fr))] items-center rounded-full border border-ink p-[3px] font-mono text-[10.5px] leading-none tabular-nums select-none sm:text-[12px]"
    >
      <motion.span
        aria-hidden
        className="absolute top-[3px] bottom-[3px] left-[3px] w-[calc(50%-3px)] rounded-full bg-ink"
        animate={{ x: night ? "100%" : "0%" }}
        transition={{ type: "spring", stiffness: 520, damping: 32 }}
      />
      {STATES.map((s) => {
        const on = (s.value === "night") === night;
        return (
          <span
            key={s.value}
            aria-hidden
            className={`relative z-10 flex h-full items-center justify-center gap-1 rounded-full px-1.5 whitespace-nowrap transition-colors duration-300 sm:px-3 ${
              on ? "text-canvas" : "text-muted"
            }`}
          >
            <span className={on && s.value === "night" ? "text-accent" : ""}>{s.icon}</span>
            <span>
              {s.time}
              <span className="max-sm:hidden"> {s.meridiem}</span>
            </span>
          </span>
        );
      })}
    </button>
  );
}
