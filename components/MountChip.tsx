import { ESTIMATE_PROVENANCE, type CatalogItem } from "@/data/catalog";
import { mountBadge } from "@/lib/roomItems";
import { ProvenanceTag } from "./ProvenanceTag";

/** How a piece goes into a room: Freestanding, Clamp or No-Drill. A small mono tag, never an accent fill. */
export function MountChip({ item, className = "" }: { item: CatalogItem; className?: string }) {
  const badge = mountBadge(item);
  const { retail } = item;
  return (
    <span className={`inline-flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[10.5px] leading-snug tracking-normal text-muted ${className}`}>
      <span data-mount-badge={badge} className="inline-flex h-[18px] items-center rounded-full border border-line px-2 whitespace-nowrap">
        {badge}
      </span>
      <ProvenanceTag provenance={retail.provenance} />
      {retail.provenance !== ESTIMATE_PROVENANCE && retail.installationNote && (
        <span className="basis-full">{retail.installationNote}</span>
      )}
    </span>
  );
}
