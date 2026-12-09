import "server-only";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/require-permission";
import { getCashierBusinessDayRange } from "@/lib/cashier/cashier-business-day";

export async function getPaidOrderReceipts(searchParams: Promise<{ q?: string; scope?: string }>) {
  await requirePermission(PERMISSIONS.ORDER_VIEW_ALL);
  const params = await searchParams;
  const q = params.q?.trim() ?? "";
  const allTime = params.scope === "all";
  const { start, end } = getCashierBusinessDayRange();
  const orderNumber = /^#?\d+$/.test(q) ? Number(q.replace("#", "")) : undefined;
  const orders = await prisma.order.findMany({
    where: {
      status: "PAID",
      ...(allTime ? {} : { closedAt: { gte: start, lt: end } }),
      ...(orderNumber ? { orderNumber } : {}),
    },
    orderBy: { closedAt: "desc" },
    take: 50,
    include: {
      table: { select: { name: true } },
      customer: { select: { fullName: true } },
      waiter: { select: { fullName: true } },
      cashier: { select: { fullName: true } },
      payments: { select: { method: true } },
      _count: { select: { orderItems: true } },
    },
  });
  return { q, allTime, orders };
}
