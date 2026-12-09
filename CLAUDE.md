# TALO: house rules

TALO is a luxury editorial, shoppable lookbook of aesthetic workspaces, cozy bedrooms and minimalist creator studios. The art direction is **Warm Brutalist Editorial**: a printed interiors magazine you can shop from. Every change must keep that aesthetic. Read this file before touching UI.

## Stack

- Next.js 15 (App Router) + React 19 + TypeScript (strict, `noUncheckedIndexedAccess`).
- Tailwind CSS v4 via `@tailwindcss/postcss`. Tokens live in `app/globals.css` (`@theme inline`); there is no `tailwind.config`.
- Framer Motion for all motion. `MotionConfig reducedMotion="user"` wraps the app in `components/Providers.tsx`.
- Fonts are self-hosted through `@fontsource` (no network fetch at build time).
- Run `npm run typecheck` and `npm run build` before every commit. Both must pass with zero errors.

## Design tokens

Raw values sit on `:root` and flip under `html[data-light="night"]`. Always use the Tailwind names (`bg-canvas`, `text-ink`, `border-line`…), never hard-coded hex, so the lighting switch keeps working.

| Token | Morning Sunlit | 2700K After Hours | Use |
|---|---|---|---|
| `canvas` | `#F5F2EB` Warm Alabaster Paper | `#141311` deep warm charcoal | Page background |
| `surface` | `#EDE8DE` Raw Linen | `#1E1C19` | Drawer, chips, footer, image placeholder |
| `ink` | `#181715` Charcoal Espresso | `#EFE6D6` | Text, primary buttons |
| `muted` | `#6E6A63` | `#9B9284` | Secondary text, meta |
| `accent` | `#D95D39` Terracotta Vermilion | `#E8794F` | Hotspots, "Add to My Room", active states only |
| `line` | ink at 14% | cream at 13% | Hairlines and borders |
| `glass` / `glass-edge` | alabaster at 72% / ink at 10% | charcoal at 70% / amber at 14% | Glassmorphic spec cards, dock, header |
| `paper` / `receipt-ink` | `#F8F5EE` / `#24211D` | `#EFE7D8` / `#24211D` | Thermal receipt only. It stays light in both modes |

Hard rules:

- **Never** use pure `#FFFFFF` or `#000000`. The lightest colour is `#F5F2EB`; on-accent text uses `#F5F2EB`.
- **No** Inter, Roboto, Arial or system-UI as the visible face. **No** purple or blue gradients. **No** generic SaaS card grids (identical rounded cards with a soft grey shadow).
- Accent is a signal, not decoration. Use it for pins, the add action, active filter states and the checklist. Don't use it for big fills or headings.
- Gradients appear only as light: the after-hours amber glow (`.after-hours-glow`), the photo tint (`.photo-tint`) and the pin spotlight. No decorative gradient washes.

## Typography

| Role | Family | Notes |
|---|---|---|
| Display / headings | `font-serif` (Instrument Serif 400 + italic) | Tight tracking: −0.015em to −0.055em. Leading 0.78–1.0. Masthead `clamp(7.5rem, 24vw, 21rem)`. |
| UI / body | `font-sans` (Plus Jakarta Sans Variable) | 13–16px. Body leading 1.65, measure ≤ 52ch. |
| Prices / specs / meta | `font-mono` (JetBrains Mono Variable) | All prices, totals, counts, kelvin values, receipt text. Use `tabular-nums` in lists. |

- Sentence case everywhere. No tracked-out ALL-CAPS eyebrows. The masthead wordmark `TALO` and the specification sheet label `SPECIFICATION NO. 01` are the only all-caps text.
- Italic serif is the one emphasis device for display text (for example "Spaces Worth *Living In*"). Don't add coloured words in headlines.
- Serif story paragraphs (`text-[22px] leading-[1.4]`) are the editorial voice. Sans is for UI.

## Taste dials

`DESIGN_VARIANCE: 8`, `MOTION_INTENSITY: 9`, `VISUAL_DENSITY: 3`.

- **Variance 8:** asymmetric 12-column grids. Room spreads alternate 7/5 and 5/6 splits, mirroring sides (`flip`). Never put two consecutive sections on the same grid.
- **Motion 9:** motion answers actions and carries one orchestrated page-load (masthead letters rise, rule draws, canvas settles, pins pop in sequence). Springs by default (`stiffness 380–520, damping 22–34`). Editorial easing for tweens: `[0.22, 1, 0.36, 1]`, also `--ease-editorial`. Always respect reduced motion.
- **Density 3:** generous whitespace, about 1 idea per viewport, large photos (4:5), short copy.

## Components (in `components/`)

- **`HotspotCanvas` + `useHotspots`**: a 4:5 photo with pins. Photos always use `photoUrl(photo, width)` (Unsplash `fit=crop` at 4:5) so `x`/`y` percentages line up at every size.
  - Pins are 44px hit targets with an 18px terracotta dot and a `.pin-ring` pulse. A plus rotates into × when open; a saved item shows a check.
  - Open behaviour: mouse hover opens (220ms grace to travel into the card), click or tap pins it open, focus opens, Escape closes and returns focus, an outside click closes.
  - The active pin dims the photo with a radial spotlight and nudges a 2.5% zoom anchored on the pin.
  - The spec card is portalled to `<body>` with `position: fixed` and placed by `place()`: right of the pin, then left, then stacked above or below, clamped to the viewport using `documentElement.clientWidth`, below the 76px header. It must never clip. It re-measures on scroll and resize and closes when its pin leaves the viewport.
  - Card contents in order: brand and category, serif name, material note, mono price, "+ Add to My Room" (toggles to "✓ In My Room — remove"), "Shop at {Brand} ↗" (`rel="noopener noreferrer sponsored"`).
- **`ProductList`**: the text index under each photo. Hovering a row lights its pin through the shared `useHotspots`. Mark it with `data-product-list` so outside-click logic ignores it.
- **`LightSwitch`**: a two-state pill, `☀ 10:00 AM` / `☾ 9:30 PM` (`role="switch"`, times shorten to `10:00` / `9:30` under 640px). Sets `data-light` on `<html>`; colours transition over 700–900ms and photos get `--photo-filter` plus `.photo-tint`. An inline script in `layout.tsx` applies the stored mode (`talo.room.v1`.lighting), the html background and `theme-color` before first paint. In the Room Architect plan, `--daylight` is a cool-neutral window beam by day, `--room-floor` / `--room-piece` flip to `#181614` / `#211E1B` at night, and every placed `lighting` item gets a `.lamp-pool` 2700K radial glow (`--lamp-glow`) that fades in after hours. With no lamp placed at night the plan shows the one-line note "No task or floor lamp placed yet — add a lamp to preview warm 2700K zones".
- **`FilterDock`**: a fixed bottom glass pill, shown while `#rooms` is in view. Two radio groups (Mood, Budget) with `layoutId` spring indicators (`dock-mood`, `dock-budget`) and a live room count. Changing a filter scrolls back to the top of the list if needed. The empty state names the clash and offers a one-click fix.
- **`SetupSpread`**: one room as a magazine spread: mood and budget chips, serif title, dateline, serif story, product list, room total, "Add all N to My Room".
- **`ReceiptDrawer`**: the "My Room" slide-over. A thermal receipt (mono, dashed rules, zig-zag `.receipt-edge`, a barcode generated from the saved ids) prints downward when it opens. Then "Copy Shareable Setup Link" (`?room=id1,id2`) and a shopping checklist with progress and per-item shop links. Focus goes to close, Escape closes, body scroll is locked.
- **`RoomProvider`**: saved ids, checked ids and lighting, persisted to `localStorage` key `talo.room.v1`. Merges `?room=` on load, drops unknown ids, opens the drawer and cleans the URL.
- **Global texture**: `.grain` (animated SVG turbulence, multiply by day and overlay at night) and `.after-hours-glow`.

## Data (`data/setups.ts`)

- `Setup`: `id`, `title`, `dateline`, `mood` (one of `MOODS`), `budget` (one of `BUDGETS`), `photo` (Unsplash id after `photo-`), `story`, and 5–6 `products`.
- `Product`: `id` (`${setupId}-${slug}`, used in share links, so never rename a live one), `brand`, `name`, `price` (whole USD), `category`, `note` (one sentence in a design-magazine voice about material and feel), `href` (affiliate placeholder `https://talo-sooty.vercel.app/go/{id}`), `x`/`y` (0–100 percentages kept between 15 and 85).
- The budget tier must match the room's real total: Under $600 < $600, $600–$1,800 between those, Dream Setup $2k+ ≥ $2,000.
- Before adding a photo, check that the URL returns 200 and place pins on a gridded 4:5 crop of the actual image.

## Copy voice

Plain verbs, sentence case, specific. Buttons say exactly what happens ("Add all 6 to My Room", "Copy Shareable Setup Link"). Empty states give direction ("Tap a terracotta pin… Your picks print here."). Material notes read like a magazine caption, not marketing.

## Accessibility floor

- Pins carry `aria-label` (brand, name and price) and `aria-expanded`. Filters are radio groups. The drawer is `role="dialog" aria-modal`.
- Visible `:focus-visible` ring in accent. Minimum 44px touch targets on pins.
- Every hotspot is also reachable as a list row with its own add button.
- No horizontal overflow at 390px. Grid tracks use `minmax(0,1fr)`.

## Specification sheet, links and storage (TALO)

- The guided setup bar is a bordered **specification sheet**: `1px solid ink` hairlines between lettered cells (A budget cap, B room, C already own, D advanced). Plan first, browse second.
- Controls sink one pixel when pressed (global `:active` rule). Everything numeric is tabular (`body` and `.font-mono`), so totals never jitter.
- `ProvenanceTag` separates a verified listing (**Exact Item** or **Curated Match**: solid ink with a check) from a **Similar Style Estimate** (dashed, quieter). A piece only counts as verified when its catalog `retail` snapshot says so.
- Saved rooms live under `talo.room.v1`. Legacy `coze.*` keys migrate on load in `RoomProvider` and are then removed.
- On phones (under 640px) the My Room drawer, the Room Architect inspector, the share dialog and the first-person product card are bottom sheets with `env(safe-area-inset-bottom)` padding.
