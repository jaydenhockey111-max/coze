"use client";

import { MotionConfig } from "framer-motion";
import type { ReactNode } from "react";
import { RoomProvider } from "./RoomProvider";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user" transition={{ type: "spring", stiffness: 380, damping: 32 }}>
      <RoomProvider>{children}</RoomProvider>
    </MotionConfig>
  );
}
