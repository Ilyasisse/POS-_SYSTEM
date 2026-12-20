import Image from "next/image";
import type { ReactNode } from "react";

import StaffShell from "@/components/staff/layout/StaffShell";
import { getPermissionsForRole, PERMISSIONS } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/require-permission";

type InventoryLayoutProps = {
  children: ReactNode;
};

export default async function InventoryLayout({ children }: InventoryLayoutProps) {
  const currentUser = await requirePermission(PERMISSIONS.INVENTORY_VIEW, {
    stations: ["CABITAAN"],
  });

  return (
    <StaffShell
      currentUser={{
        fullName: currentUser.fullName,
        role: currentUser.role,
        station: currentUser.station ?? null,
        permissions: getPermissionsForRole(currentUser.role),
      }}
      workspaceLabel="Inventory"
      workspaceDescription="Cabitaan supply use"
      mobileWorkspace={
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Image
            src="/newer_logo.png"
            width={32}
            height={32}
            alt=""
            className="size-8 rounded-md object-contain"
          />
          Mash Allah Cafe
        </div>
      }
    >
      {children}
    </StaffShell>
  );
}
