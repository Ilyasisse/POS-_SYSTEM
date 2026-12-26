"use client";

import { Search } from "lucide-react";

import { ModeToggle } from "@/components/mode-toggle";
import {
  Sidebar,
  SidebarInset,
  SidebarTrigger,
  SidebarRail,
  SidebarProvider,
} from "@/components/ui/sidebar";
import type { StaffShellProps } from "./StaffShell";
import PaymentGatewayBanner from "./PaymentGatewayBanner";
import CashierAvailability from "./CashierAvailability";
import CustomerOrderNotifications from "./CustomerOrderNotifications";
import StaffSidebar from "./StaffSidebar";

type StaffShellClientProps = StaffShellProps & {
  defaultSidebarOpen: boolean;
};

export default function StaffShellClient({
  children,
  currentUser,
  counts,
  navigationScope = "all",
  workspaceLabel,
  workspaceDescription,
  mobileWorkspace,
  tone = "light",
  searchSlot,
  headerActions,
  defaultSidebarOpen,
}: StaffShellClientProps) {
  return (
    <SidebarProvider
      defaultOpen={defaultSidebarOpen}
      className="staff-shell bg-background text-foreground min-h-screen"
      data-surface-tone={tone}
    >
      <Sidebar collapsible="icon">
        <StaffSidebar currentUser={currentUser} counts={counts} navigationScope={navigationScope} />
        <SidebarRail />
      </Sidebar>

      <SidebarInset className="w-full min-w-0">
        <header className="border-border/70 bg-background/90 sticky top-0 z-30 border-b backdrop-blur-xl">
          <div className="flex min-h-16 items-center gap-3 px-3 sm:px-5 lg:px-6">
            <SidebarTrigger className="shrink-0" />

            {mobileWorkspace && <div className="min-w-0 lg:hidden">{mobileWorkspace}</div>}
            <div className={mobileWorkspace ? "hidden min-w-0 lg:block" : "min-w-0"}>
              <p className="text-muted-foreground text-[11px] tracking-[0.24em] uppercase">
                {workspaceLabel}
              </p>
              {workspaceDescription ? (
                <p className="text-foreground truncate text-sm font-semibold">
                  {workspaceDescription}
                </p>
              ) : null}
            </div>

            {searchSlot ? (
              <div className="relative ml-auto hidden w-[min(21rem,34vw)] md:block">
                <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                {searchSlot}
              </div>
            ) : null}

            {headerActions ? (
              <div className="hidden items-center gap-2 sm:flex">{headerActions}</div>
            ) : null}

            <div className="ml-auto flex items-center gap-2">
              {currentUser.role === "CASHIER" ? <CashierAvailability /> : null}
              <ModeToggle />
              {headerActions ? (
                <div className="flex items-center gap-2 sm:hidden">{headerActions}</div>
              ) : null}
            </div>
          </div>
          {searchSlot ? (
            <div className="border-border/70 border-t px-3 py-3 md:hidden">
              <div className="relative">
                <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                {searchSlot}
              </div>
            </div>
          ) : null}
        </header>

        <PaymentGatewayBanner />
        {["CASHIER", "WAITER", "ADMIN", "MANAGER"].includes(currentUser.role) ? (
          <CustomerOrderNotifications
            waiter={currentUser.role === "WAITER"}
            manager={currentUser.role === "ADMIN" || currentUser.role === "MANAGER"}
          />
        ) : null}

        <div className="min-h-[calc(100vh-4rem)]">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
