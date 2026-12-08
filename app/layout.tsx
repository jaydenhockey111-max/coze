import type { Metadata, Viewport } from "next";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";
import { Providers } from "@/components/Providers";

export const metadata: Metadata = {
  metadataBase: new URL("https://talo.room"),
  title: "TALO — Issue 01: Spaces Worth Living In",
  description:
    "A shoppable lookbook of aesthetic workspaces, cozy bedrooms and minimalist creator studios. Explore curated pieces and close matches to recreate the look.",
  openGraph: {
    title: "TALO — Issue 01: Spaces Worth Living In",
    description: "Six rooms with curated pieces and close matches. Build your own room receipt.",
    siteName: "TALO",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F5F2EB" },
    { media: "(prefers-color-scheme: dark)", color: "#141311" },
  ],
};

// Sets the lighting mode before first paint so night readers never see a flash of daylight.
const lightingScript = `try{var s=JSON.parse(localStorage.getItem("talo.room.v1")||localStorage.getItem("coze.room.v1")||"{}");document.documentElement.dataset.light=s.lighting==="night"?"night":"morning"}catch(e){document.documentElement.dataset.light="morning"}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-light="morning" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: lightingScript }} />
      </head>
      <body className="min-h-dvh bg-canvas text-ink">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
