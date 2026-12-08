import { ESTIMATE_PROVENANCE, type Provenance } from "@/data/catalog";

/**
 * Says how far to trust a price and link. An Exact Item or Curated Match is a
 * verified listing: solid ink with a check. A Similar Style Estimate is a close
 * match with a typical retail price: dashed and quieter.
 */
export function ProvenanceTag({ provenance, className = "" }: { provenance: Provenance; className?: string }) {
  const estimate = provenance === ESTIMATE_PROVENANCE;
  return (
    <span
      data-provenance={provenance}
      className={`inline-flex h-[18px] items-center gap-1 rounded-full px-2 font-mono text-[10.5px] leading-none tracking-normal whitespace-nowrap ${
        estimate ? "border border-dashed border-muted text-muted" : "border border-ink bg-ink text-canvas"
      } ${className}`}
    >
      {!estimate && <span aria-hidden>✓</span>}
      {provenance}
    </span>
  );
}
