import { SITE_HOST } from "@/lib/site";

export function Colophon() {
  return (
    <footer id="colophon" className="relative border-t border-line bg-surface">
      <div className="mx-auto grid max-w-[1440px] gap-12 px-4 py-20 sm:px-8 lg:grid-cols-12">
        <div className="lg:col-span-6">
          <p className="font-serif text-[clamp(3rem,7vw,6rem)] leading-[0.88] tracking-[-0.04em]">
            Rooms first.
            <br />
            <em className="italic text-muted">Then the shopping.</em>
          </p>
        </div>
        <dl className="grid gap-8 text-[14.5px] leading-[1.65] sm:grid-cols-3 lg:col-span-6">
          <div>
            <dt className="font-serif text-[22px] leading-tight">How it works</dt>
            <dd className="mt-2 text-muted">
              Explore the photo pins and the curated shopping list for each room. Save your picks to your room receipt.
            </dd>
          </div>
          <div>
            <dt className="font-serif text-[22px] leading-tight">Sharing a room</dt>
            <dd className="mt-2 text-muted">
              Your receipt lives in this browser. Copy the setup link and anyone who opens it gets the same list.
            </dd>
          </div>
          <div>
            <dt className="font-serif text-[22px] leading-tight">Disclosure</dt>
            <dd className="mt-2 text-muted">
              TALO may earn a commission from qualifying purchases through affiliate links. Prices are typical retail estimates.
              Photography via Unsplash.
            </dd>
          </div>
        </dl>
        <div className="flex flex-wrap items-baseline justify-between gap-4 border-t border-line pt-6 font-mono text-[12px] text-muted lg:col-span-12">
          <span>{SITE_HOST}</span>
          <span>Issue 01 / Spaces Worth Living In</span>
        </div>
      </div>
    </footer>
  );
}
