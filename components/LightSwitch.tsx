"use client";

import { motion } from "framer-motion";
import { useRoom } from "./RoomProvider";

/**
 * Tactile two-position switch: "Morning Sunlit" ↔ "2700K After Hours".
 * The knob is a sun by day and a lit filament bulb at night.
 */
export function LightSwitch() {
  const { lighting, setLighting } = useRoom();
  const night = lighting === "night";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={night}
      aria-label={night ? "2700K After Hours lighting on. Switch to Morning Sunlit" : "Morning Sunlit lighting on. Switch to 2700K After Hours"}
      onClick={() => setLighting(night ? "morning" : "night")}
      className="group flex items-center gap-3 rounded-full py-1 pr-1 pl-0 sm:pl-3"
    >
      <span className="hidden min-w-[92px] text-right font-mono text-[11px] leading-tight text-muted sm:block">
        <motion.span key={lighting} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="block">
          {night ? "2700K" : "5600K"}
          <span className="block text-ink">{night ? "After Hours" : "Morning Sunlit"}</span>
        </motion.span>
      </span>

      <span
        className="relative block h-9 w-[72px] rounded-full border border-line bg-surface shadow-[inset_0_2px_6px_rgba(24,23,21,0.18)]"
        aria-hidden
      >
        {/* track tick marks like a dimmer plate */}
        <span className="absolute inset-y-0 left-1/2 my-auto h-3 w-px -translate-x-1/2 bg-line" />
        <motion.span
          className="absolute top-[3px] left-[3px] grid size-[28px] place-items-center rounded-full"
          animate={{
            x: night ? 36 : 0,
            backgroundColor: night ? "#2A2520" : "#F5F2EB",
            boxShadow: night
              ? "0 0 0 1px rgba(255,190,130,0.25), 0 0 22px 4px rgba(232,121,79,0.55), 0 2px 4px rgba(0,0,0,0.5)"
              : "0 0 0 1px rgba(24,23,21,0.12), 0 3px 8px rgba(24,23,21,0.22)",
          }}
          whileTap={{ scale: 0.88 }}
          transition={{ type: "spring", stiffness: 520, damping: 30 }}
        >
          <motion.svg
            viewBox="0 0 24 24"
            className="size-[18px]"
            animate={{ rotate: night ? 0 : 90 }}
            transition={{ type: "spring", stiffness: 200, damping: 18 }}
          >
            {night ? (
              <>
                <path d="M9 18h6M10 21h4" stroke="#E8794F" strokeWidth="1.6" strokeLinecap="round" fill="none" />
                <path
                  d="M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.9V16h5v-.2c0-.8.4-1.5 1-1.9A6 6 0 0 0 12 3Z"
                  fill="#F2A56B"
                  stroke="#E8794F"
                  strokeWidth="1.2"
                />
                <path d="M10.5 12.5 12 9l1.5 3.5" stroke="#7A2E14" strokeWidth="1.1" fill="none" strokeLinecap="round" />
              </>
            ) : (
              <>
                <circle cx="12" cy="12" r="4.2" fill="#D95D39" />
                {Array.from({ length: 8 }).map((_, i) => {
                  const a = (i * Math.PI) / 4;
                  return (
                    <line
                      key={i}
                      x1={12 + Math.cos(a) * 7}
                      y1={12 + Math.sin(a) * 7}
                      x2={12 + Math.cos(a) * 9.4}
                      y2={12 + Math.sin(a) * 9.4}
                      stroke="#D95D39"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                  );
                })}
              </>
            )}
          </motion.svg>
        </motion.span>
      </span>
    </button>
  );
}
