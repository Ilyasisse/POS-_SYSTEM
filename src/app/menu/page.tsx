import type { Metadata } from "next";
import MenuRouteWrapper from "./_components/MenuRouteWrapper";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Menu | Maash Allah Cafe",
  description:
    "Find your next favorite at Maash Allah Cafe in Bosaso. Explore our menu of fresh meals, coffee, and refreshing drinks, with prices to help you choose.",

  icons: {
    icon: {
      url: "/menu-icon.png",
      sizes: "64x64",
      type: "image/png",
    },
  },

  openGraph: {
    title: "Menu | Maash Allah Cafe",
    description:
      "Find your next favorite at Maash Allah Cafe in Bosaso. Explore our menu of fresh meals, coffee, and refreshing drinks, with prices to help you choose.",
    siteName: "Maash Allah Cafe",
    type: "website",
  },
};
export default function MenuPage() {
  return <MenuRouteWrapper />;
}
