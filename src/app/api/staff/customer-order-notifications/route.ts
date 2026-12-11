import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/current-user";
export const dynamic = "force-dynamic";
export async function GET() {
  const user = await getCurrentUser();
  if (!user?.isActive || !["CASHIER", "WAITER", "ADMIN", "MANAGER"].includes(user.role))
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  if (user.role === "ADMIN" || user.role === "MANAGER") {
    // Count both live queues in one round trip and one database snapshot.
    const [counts] = await prisma.$queryRaw<{ checkouts: bigint; receipts: bigint }[]>`
      SELECT
        (SELECT count(*) FROM public."CustomerCheckout"
          WHERE status IN ('REVIEW', 'NEEDS_HELP')) AS checkouts,
        (SELECT count(*) FROM public."MobileMoneyReceipt"
          WHERE (status = 'AVAILABLE' AND direction = 'INCOMING'
            AND "assignedPaymentRequestId" IS NULL)
            OR status = 'NEEDS_REVIEW') AS receipts
    `;
    const checkouts = Number(counts.checkouts);
    const receipts = Number(counts.receipts);
    return NextResponse.json(
      { notifications: [], paymentReview: { checkouts, receipts } },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const notifications = await prisma.auditLog.findMany({
    where: {
      action: "customer_order.assigned",
      entityType: "Staff",
      entityId: user.id,
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) },
    },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { id: true, newValue: true, relatedEntityId: true },
  });
  const orderIds = notifications.flatMap((item) =>
    item.relatedEntityId ? [item.relatedEntityId] : [],
  );
  const orders = orderIds.length
    ? await prisma.order.findMany({
        where: {
          id: {
            in: orderIds,
          },
          kitchenTicketState: { is: { pickupStatus: { not: "DELIVERED" } } },
        },
        select: { id: true },
      })
    : [];
  const ids = new Set(orders.map((order) => order.id));
  return NextResponse.json(
    {
      notifications: notifications.filter(
        (item) => item.relatedEntityId && ids.has(item.relatedEntityId),
      ),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
