import type { ReactNode } from "react";
import MenuChrome from "./_components/MenuChrome";
import MenuHero from "./_components/MenuHero";
import MenuFooter from "./_components/MenuFooter";
import { MENU_CAFE_NAME, MENU_HERO_IMAGE } from "@/lib/menu/menu-config";

/** Keep the LCP image outside the page's automatic loading boundary. */
export default function MenuLayout({ children }: { children: ReactNode }) {
  return (
    <main className="text-foreground dark:bg-background dark:text-foreground min-h-screen bg-[#f7efe6]">
      <MenuChrome cafeName={MENU_CAFE_NAME} />
      <MenuHero heroImage={MENU_HERO_IMAGE} />
      {children}
      <MenuFooter cafeName={MENU_CAFE_NAME} />
    </main>
  );
}
