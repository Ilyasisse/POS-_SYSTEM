import { prisma } from "@/lib/prisma";

export async function getCashierTableSnapshot() {
  const activeTables = await prisma.table.findMany({
    where: { isActive: true },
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
  });

  const occupiedTables = [];
  const availableTables: Array<{ id: string; name: string }> = [];
  for (const table of activeTables) {
    if (table.orders.length) occupiedTables.push(table);
    else availableTables.push({ id: table.id, name: table.name });
  }

  return { occupiedTables, availableTables };
}
