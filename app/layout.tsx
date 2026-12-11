import type { Metadata, Viewport } from "next";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";
import { Providers } from "@/components/Providers";
import { SITE_URL } from "@/lib/site";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "TALO — Issue 01: Spaces Worth Living In",
  description:
    "A shoppable lookbook of aesthetic workspaces, cozy bedrooms and minimalist creator studios. Explore curated pieces and close matches to recreate the look.",
  alternates: { canonical: "/" },
  openGraph: {
    url: "/",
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
const lightingScript = `try{var s=JSON.parse(localStorage.getItem("talo.room.v1")||"{}"),n=s.lighting==="night",d=document.documentElement;d.dataset.light=n?"night":"morning";d.style.backgroundColor=n?"#141311":"#F5F2EB";var m=document.querySelectorAll('meta[name="theme-color"]');for(var i=0;i<m.length;i++)m[i].setAttribute("content",n?"#141311":"#F5F2EB")}catch(e){document.documentElement.dataset.light="morning"}`;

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
