import { Colophon } from "@/components/Colophon";
import { Header } from "@/components/Header";
import { Hero } from "@/components/Hero";
import { ReceiptDrawer } from "@/components/ReceiptDrawer";
import { RoomArchitect } from "@/components/RoomArchitect";
import { Rooms } from "@/components/Rooms";

export default function Home() {
  return (
    <>
      <div aria-hidden className="after-hours-glow" />
      <div aria-hidden className="grain" />
      <Header />
      <main className="relative z-[1]">
        <Hero />
        <RoomArchitect />
        <Rooms />
      </main>
      <Colophon />
      <ReceiptDrawer />
    </>
  );
}
