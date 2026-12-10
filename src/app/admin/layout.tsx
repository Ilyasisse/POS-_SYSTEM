import type { ReactNode } from "react";
import AdminShell from "@/components/admin/layout/AdminShell";
import { getPermissionsForRole, PERMISSIONS } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/require-permission";
import { prisma } from "@/lib/prisma";
import { getAdminCatalogCounts } from "@/lib/admin/admin-catalog-counts";

type AdminLayoutProps = {
  children: ReactNode;
};

export default async function AdminLayout({ children }: AdminLayoutProps) {
  const currentUser = await requirePermission(PERMISSIONS.ADMIN_ACCESS);
  const [catalogCounts, openOrdersCount] = await Promise.all([
    getAdminCatalogCounts(),
    prisma.order.count({
      where: {
        status: "OPEN",
      },
    }),
  ]);

  return (
    <AdminShell
      currentUser={{
        fullName: currentUser.fullName,
        role: currentUser.role,
        station: currentUser.station ?? null,
        permissions: getPermissionsForRole(currentUser.role),
      }}
      counts={{
        ...catalogCounts,
        orders: openOrdersCount,
      }}
    >
      {children}
    </AdminShell>
  );
}
