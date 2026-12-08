"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A product photo that falls back to an editorial caption plate (serif label on
 * linen) if the image cannot load. Fills its positioned parent.
 */
export function Photo({ src, label, className = "" }: { src: string; label: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLImageElement>(null);

  // An image that failed before hydration never fires onError, so check once on mount.
  useEffect(() => {
    const img = ref.current;
    if (img && img.complete && img.naturalWidth === 0) setFailed(true);
  }, [src]);

  if (failed) {
    return (
      <span
        aria-hidden
        data-photo-fallback
        className={`flex items-end bg-surface p-3 font-serif text-[22px] leading-[0.95] tracking-[-0.02em] text-ink italic ${className}`}
      >
        {label}
      </span>
    );
  }
  return (
    <img
      ref={ref}
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={`photo-warmth object-cover ${className}`}
    />
  );
}
