import type { CatalogItem } from "@/data/catalog";
import { mountBadge } from "@/lib/roomItems";

/** How a piece goes into a room: Freestanding, Clamp or No-Drill. A small mono tag, never an accent fill. */
export function MountChip({ item, className = "" }: { item: CatalogItem; className?: string }) {
  const badge = mountBadge(item);
  return (
    <span
      data-mount-badge={badge}
      className={`inline-flex h-[18px] items-center rounded-full border border-line px-2 font-mono text-[10.5px] leading-none whitespace-nowrap text-muted ${className}`}
    >
      {badge}
    </span>
  );
}
