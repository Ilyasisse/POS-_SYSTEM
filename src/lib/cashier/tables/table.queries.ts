import "server-only";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/auth/require-permission";
import { PERMISSIONS } from "@/lib/auth/permissions";

export async function getCashierOrderTables(requestedTableId: string) {
  await requirePermission(PERMISSIONS.ORDER_CREATE);
  return prisma.table.findMany({
    where: {
      isActive: true,
      OR: [
        {
          orders: {
            none: {
              status: "OPEN",
              type: "DINE_IN",
            },
          },
        },
        ...(requestedTableId ? [{ id: requestedTableId }] : []),
      ],
    },
    select: {
      id: true,
      name: true,
    },
    orderBy: {
      name: "asc",
    },
  });
}
