import "server-only";
import { prisma } from "@/lib/prisma";

/** Protected by getCashierDashboard; retains the existing single-cafe scope. */
export async function getCashierDashboardTables() {
  return Promise.all([
    prisma.table.findMany({
      where: {
        isActive: true,
        orders: {
          some: {
            status: "OPEN",
            type: "DINE_IN",
          },
        },
      },
      orderBy: { name: "asc" },
      include: {
        orders: {
          where: {
            status: "OPEN",
            type: "DINE_IN",
          },
          orderBy: { createdAt: "desc" },
          include: {
            cashier: { select: { fullName: true } },
            tableCheck: { select: { checkNumber: true } },
            orderItems: {
              select: {
                id: true,
                productName: true,
                qty: true,
              },
              orderBy: { createdAt: "asc" },
            },
            payments: {
              select: { amountPaid: true },
            },
          },
        },
      },
    }),
    prisma.table.findMany({
      where: {
        isActive: true,
        orders: {
          none: {
            status: "OPEN",
            type: "DINE_IN",
          },
        },
      },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
}
