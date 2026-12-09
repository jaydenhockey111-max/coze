"use client";

import { useEffect, useId, useRef, useState } from "react";
import { STYLES, type Provenance, type Style } from "@/data/catalog";
import { money } from "@/lib/format";
import { SITE_HOST } from "@/lib/site";
import { useRoom } from "./RoomProvider";

export interface BlueprintItem {
  id: string;
  brand: string;
  name: string;
  price: number;
  provenance: Provenance;
  imageUrl: string;
  pin?: { x: number; y: number };
}

interface Props {
  items: readonly BlueprintItem[];
  suggestedStyle: Style;
}

const FORMATS = {
  story: { label: "9:16 story", height: 1920, gridTop: 520, photoHeight: 380, footer: 1675 },
  post: { label: "1:1 post", height: 1080, gridTop: 290, photoHeight: 224, footer: 995 },
} as const;
type Format = keyof typeof FORMATS;

const WIDTH = 1080;
const GUTTER = 64;
const COLUMN_GAP = 34;
const CONTENT_WIDTH = WIDTH - 2 * GUTTER;

async function loadImage(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, credentials: "omit" });
  if (!response.ok) throw new Error("Could not load thumbnail");
  return createImageBitmap(await response.blob());
}

function fitText(ctx: CanvasRenderingContext2D, text: string, width: number) {
  if (ctx.measureText(text).width <= width) return text;
  const characters = Array.from(text);
  while (characters.length && ctx.measureText(`${characters.join("")}…`).width > width) {
    characters.pop();
  }
  return `${characters.join("").trimEnd()}…`;
}

function drawThumbnail(
  ctx: CanvasRenderingContext2D,
  image: ImageBitmap,
  pin: BlueprintItem["pin"],
  x: number,
  y: number,
  width: number,
  height: number,
) {
  const availableWidth = image.width * (pin ? 0.48 : 1);
  const availableHeight = image.height * (pin ? 0.48 : 1);
  const cropWidth = Math.min(availableWidth, availableHeight * width / height);
  const cropHeight = cropWidth * height / width;
  const focusX = image.width * ((pin?.x ?? 50) / 100);
  const focusY = image.height * ((pin?.y ?? 50) / 100);
  const sourceX = Math.max(0, Math.min(image.width - cropWidth, focusX - cropWidth / 2));
  const sourceY = Math.max(0, Math.min(image.height - cropHeight, focusY - cropHeight / 2));
  ctx.drawImage(image, sourceX, sourceY, cropWidth, cropHeight, x, y, width, height);
}

function drawCard(
  canvas: HTMLCanvasElement,
  format: Format,
  roomStyle: Style,
  summary: string,
  subtotal: number,
  featured: readonly BlueprintItem[],
  photos: ReadonlyMap<string, ImageBitmap>,
) {
  const { height, gridTop, photoHeight, footer } = FORMATS[format];
  canvas.width = WIDTH;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable");

  const theme = getComputedStyle(document.documentElement);
  const paper = theme.getPropertyValue("--paper").trim();
  const ink = theme.getPropertyValue("--color-receipt-ink").trim();
  const displayFont = theme.getPropertyValue("--font-serif").trim() || "Georgia, serif";
  const detailFont = theme.getPropertyValue("--font-mono").trim() || "monospace";
  const rule = (y: number) => {
    ctx.globalAlpha = 0.3;
    ctx.fillRect(GUTTER, y, CONTENT_WIDTH, 2);
    ctx.globalAlpha = 1;
  };

  ctx.textBaseline = "top";
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.fillStyle = ink;

  const header = format === "story" ? 214 : 56;
  ctx.font = `24px ${detailFont}`;
  ctx.fillText("My Room / Shopping receipt", GUTTER, header);
  ctx.font = `108px ${displayFont}`;
  ctx.fillText(roomStyle, GUTTER, header + 42, CONTENT_WIDTH);
  ctx.font = `29px ${detailFont}`;
  ctx.fillText(money(subtotal), GUTTER, header + 149, CONTENT_WIDTH);
  ctx.font = `19px ${detailFont}`;
  ctx.fillText(summary, GUTTER, header + 188, CONTENT_WIDTH);
  rule(gridTop - 26);

  const singleRow = featured.length <= 2;
  const imageHeight = photoHeight + (singleRow ? (format === "story" ? 315 : 174) : 0);
  const columnWidth = featured.length === 1 ? CONTENT_WIDTH : (CONTENT_WIDTH - COLUMN_GAP) / 2;

  featured.forEach((item, index) => {
    const x = GUTTER + (index % 2) * (columnWidth + COLUMN_GAP);
    const y = gridTop + Math.floor(index / 2) * (imageHeight + 104);
    const photo = photos.get(item.imageUrl);
    if (photo) {
      drawThumbnail(ctx, photo, item.pin, x, y, columnWidth, imageHeight);
    } else {
      ctx.globalAlpha = 0.08;
      ctx.fillRect(x, y, columnWidth, imageHeight);
      ctx.globalAlpha = 1;
      ctx.font = `32px ${displayFont}`;
      ctx.textAlign = "center";
      ctx.fillText(item.brand, x + columnWidth / 2, y + imageHeight / 2 - 16, columnWidth - 32);
      ctx.textAlign = "left";
    }

    const badge = item.provenance === "Exact Item" ? "Verified Link" : item.provenance;
    ctx.font = `20px ${detailFont}`;
    ctx.fillStyle = paper;
    ctx.fillRect(x + 12, y + 12, ctx.measureText(badge).width + 24, 38);
    ctx.fillStyle = ink;
    ctx.fillText(badge, x + 24, y + 21);

    ctx.font = `34px ${displayFont}`;
    ctx.fillText(fitText(ctx, item.name, columnWidth), x, y + imageHeight + 12);
    ctx.font = `23px ${detailFont}`;
    ctx.fillText(fitText(ctx, `${item.brand}  /  ${money(item.price)}`, columnWidth), x, y + imageHeight + 53);
  });

  rule(footer - 15);
  ctx.font = `43px ${displayFont}`;
  ctx.fillText(SITE_HOST, GUTTER, footer);
  ctx.font = `19px ${detailFont}`;
  ctx.textAlign = "right";
  ctx.fillText("Representative photography", WIDTH - GUTTER, footer + 12);
}

function pngBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("PNG export failed"));
    }, "image/png");
  });
}

export function ShareBlueprintModal({ items, suggestedStyle }: Props) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<Format>("story");
  const [result, setResult] = useState<{ url: string; missingPhotos: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { planLink, shareUrl } = useRoom();
  const [linkState, setLinkState] = useState<"idle" | "copied" | "failed">("idle");
  const [selectedStyle, setSelectedStyle] = useState<Style | null>(null);
  const roomStyle = selectedStyle ?? suggestedStyle;
  const maxTiles = 4;
  const count = items.length;
  const shown = Math.min(count, maxTiles);
  const subtotal = items.reduce((sum, item) => sum + item.price, 0);
  const summary = `Showing ${shown} of ${count} items • Est. merchandise subtotal (excl. tax/shipping)`;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!open || !canvas) return;

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    let active = true;
    let objectUrl: string | undefined;
    setResult(null);
    setFailed(false);

    const render = async () => {
      const featured = [...items].sort((a, b) => b.price - a.price).slice(0, maxTiles);
      const urls = Array.from(new Set(featured.map(({ imageUrl }) => imageUrl)));
      const [loaded] = await Promise.all([
        Promise.allSettled(urls.map(async (url) => [url, await loadImage(url, controller.signal)] as const)),
        Promise.allSettled([
          document.fonts.load('108px "Instrument Serif"', roomStyle),
          document.fonts.load('24px "JetBrains Mono Variable"', "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ / $"),
        ]),
      ]);
      const photos = new Map(loaded.flatMap((entry) =>
        entry.status === "fulfilled" ? [entry.value] : [],
      ));

      try {
        if (!active) return;
        drawCard(canvas, format, roomStyle, summary, subtotal, featured, photos);
        const blob = await pngBlob(canvas);
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setResult({ url: objectUrl, missingPhotos: photos.size < urls.length });
      } finally {
        for (const photo of photos.values()) photo.close();
      }
    };

    void render().catch(() => {
      if (active) setFailed(true);
    });

    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, items, roomStyle, summary, subtotal, format, attempt]);

  useEffect(() => {
    if (linkState === "idle") return;
    const t = window.setTimeout(() => setLinkState("idle"), 2400);
    return () => window.clearTimeout(t);
  }, [linkState]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(planLink() ?? shareUrl());
      setLinkState("copied");
    } catch {
      setLinkState("failed");
    }
  };

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          dialogRef.current?.showModal();
          setOpen(true);
        }}
        className="min-h-12 rounded-full border border-line px-4 py-2 text-[13px] font-semibold hover:border-ink"
      >
        Export share card (9:16 story / 1:1 post)
      </button>
      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        onClose={() => {
          setOpen(false);
          setResult(null);
          setFailed(false);
        }}
        className="m-auto max-h-[calc(100dvh-1rem)] w-[calc(100%-1.5rem)] max-w-[480px] overflow-y-auto overscroll-contain border border-line bg-surface p-4 pb-[max(16px,env(safe-area-inset-bottom))] text-ink shadow-lift backdrop:bg-ink/45 max-sm:mt-auto max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-t-[18px] max-sm:border-b-0 sm:p-6"
      >
        <div className="flex items-center justify-between gap-3">
          <h3 id={titleId} className="font-serif text-[34px] leading-none">Export share card</h3>
          <form method="dialog">
            <button
              type="submit"
              aria-label="Close share card"
              className="grid size-11 place-items-center rounded-full border border-line text-xl hover:border-ink"
            >
              ×
            </button>
          </form>
        </div>
        <label className="mt-3 flex items-center justify-between gap-3 text-[13px] font-medium">
          Room style
          <select
            value={roomStyle}
            onChange={(event) => {
              const style = STYLES.find((option) => option === event.target.value);
              if (!style || style === roomStyle) return;
              setResult(null);
              setFailed(false);
              setSelectedStyle(style);
            }}
            className="min-h-11 max-w-[68%] rounded-full border border-line bg-canvas px-3 font-sans text-ink"
          >
            {STYLES.map((style) => <option key={style}>{style}</option>)}
          </select>
        </label>
        <button
          type="button"
          data-copy-room-link-modal
          onClick={copyLink}
          className="mt-4 min-h-11 w-full rounded-full border border-ink px-3 text-[13px] font-semibold transition-colors duration-150 hover:bg-ink hover:text-canvas active:translate-y-px"
        >
          {linkState === "copied" ? "Copied link ✓" : linkState === "failed" ? "Couldn’t reach the clipboard" : "Copy Room Link"}
        </button>
        <div role="group" aria-label="Card format" className="my-4 grid grid-cols-2 gap-2">
          {(Object.keys(FORMATS) as Format[]).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={option === format}
              onClick={() => {
                if (option === format) return;
                setResult(null);
                setFailed(false);
                setFormat(option);
              }}
              className="min-h-11 rounded-full border border-line px-2 text-[13px] font-semibold hover:border-ink aria-pressed:border-ink aria-pressed:bg-canvas"
            >
              {FORMATS[option].label}
            </button>
          ))}
        </div>

        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`${roomStyle} share card. ${summary}: ${money(subtotal)}`}
          hidden={!result}
          className="mx-auto h-auto max-h-[56dvh] max-w-full object-contain"
        />
        {!result && !failed && <p role="status" className="py-6 text-center text-[13px] text-muted">Preparing your card…</p>}
        {failed && (
          <div className="mt-3 text-center text-[13px]">
            <p role="status">The card couldn’t be generated.</p>
            <button
              type="button"
              onClick={() => {
                setFailed(false);
                setAttempt((current) => current + 1);
              }}
              className="min-h-11 px-4 underline underline-offset-4"
            >
              Try again
            </button>
          </div>
        )}
        {result && (
          <>
            {result.missingPhotos && (
              <p role="status" className="mt-3 text-[12px] text-muted">
                Some photos couldn’t load. Their item details are still on the card.
              </p>
            )}
            <a
              href={result.url}
              download={`talo-room-${format}.png`}
              className="mt-4 grid min-h-11 w-full place-items-center rounded-full bg-ink px-3 text-[13px] font-semibold text-canvas hover:brightness-110"
            >
              Download PNG
            </a>
          </>
        )}
      </dialog>
    </>
  );
}
