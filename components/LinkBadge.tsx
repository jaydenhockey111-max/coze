import { linkKind } from "@/lib/roomItems";

/**
 * Says what a shop link is. A verified direct link is solid ink with a check;
 * a curated style estimate is dashed and quieter, because its price and page are a close match.
 */
export function LinkBadge({ href, className = "" }: { href: string; className?: string }) {
  const kind = linkKind(href);
  return kind === "direct" ? (
    <span
      data-link-kind="direct"
      className={`inline-flex h-[20px] items-center gap-1 rounded-full border border-ink bg-ink px-2 font-mono text-[10.5px] leading-none whitespace-nowrap text-canvas ${className}`}
    >
      <span aria-hidden>✓</span> Verified direct link
    </span>
  ) : (
    <span
      data-link-kind="estimate"
      title="A search link to a close match. The price is a typical retail estimate."
      className={`inline-flex h-[20px] items-center rounded-full border border-dashed border-muted px-2 font-mono text-[10.5px] leading-none whitespace-nowrap text-muted ${className}`}
    >
      Curated style estimate
    </span>
  );
}
