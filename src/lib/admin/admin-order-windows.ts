import { prisma } from "@/lib/prisma";
import { getBusinessDayRange, getReportingWeekRange } from "@/lib/reports/reporting-calendar";

export async function getAdminOrderWindows(now: Date) {
  const today = getBusinessDayRange(now);
  const week = getReportingWeekRange(now);
  // The reporting week contains the complete current business day, including
  // overnight orders. Reuse those live rows for both dashboard windows.
  const weekOrders = await prisma.order.findMany({
    where: { createdAt: { gte: week.start, lt: week.end } },
    select: { id: true, status: true, total: true, createdAt: true },
  });
  const todayOrders = weekOrders.filter(
    (order) => order.createdAt >= today.start && order.createdAt < today.end,
  );
  return { todayOrders, weekOrders };
}
