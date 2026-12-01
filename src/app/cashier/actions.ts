"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/require-permission";
import { closeSettledTableChecks } from "@/lib/cashier/table-checks";
import { isPosPaymentMethod, remainingPaymentAmount } from "@/lib/payments/payment-methods";
import { transferOpenTableService } from "@/lib/cashier/table-transfer";
import { getPostHogClient } from "@/lib/posthog-server";

function toDecimal(value: number) {
  return new Prisma.Decimal(value);
}

function refreshCashierTableViews() {
  revalidatePath("/cashier");
  revalidatePath("/cashier/order");
  revalidatePath("/manager");
  revalidatePath("/admin/reports");
}

export async function payOpenTableOrdersFromCashier(formData: FormData) {
  const currentUser = await requirePermission(PERMISSIONS.PAYMENT_TAKE);

  const tableId = String(formData.get("tableId") ?? "").trim();
  const paymentMethod = String(formData.get("paymentMethod") ?? "").trim();
  const confirmedAmount = formData.get("confirmedAmount");

  if (
    !tableId ||
    !isPosPaymentMethod(paymentMethod) ||
    typeof confirmedAmount !== "string" ||
    !/^\d+\.\d{2}$/.test(confirmedAmount)
  ) {
    redirect("/cashier?paymentStatus=invalid_payment");
  }

  let paymentStatus = "payment_saved";

  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id" FROM "Table" WHERE "id" = ${tableId} FOR UPDATE`,
      );
      // Let any in-flight receipt assignment finish before reading what is owed.
      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id" FROM "PaymentRequest" WHERE "tableId" = ${tableId} AND "status" IN ('PENDING', 'PARTIALLY_MATCHED') ORDER BY "id" FOR UPDATE`,
      );

      const orders = await tx.order.findMany({
        where: {
          tableId,
          status: "OPEN",
          type: "DINE_IN",
        },
        select: {
          id: true,
          total: true,
          tableCheckId: true,
          payments: { select: { amountPaid: true } },
        },
      });

      if (orders.length === 0) return { status: "order_not_open" } as const;

      const closedAt = new Date();
      const settlements = orders
        .map((order) => ({
          ...order,
          remaining: remainingPaymentAmount(
            Number(order.total),
            order.payments.map((payment) => Number(payment.amountPaid)),
          ),
        }))
        .filter((order) => order.remaining > 0);
      const amountDue = settlements.reduce(
        (sum, order) => sum.plus(order.remaining),
        new Prisma.Decimal(0),
      );
      if (!amountDue.equals(confirmedAmount)) {
        return { status: "table_balance_changed" } as const;
      }
      if (settlements.length > 0) {
        await tx.payment.createMany({
          data: settlements.map((order) => ({
            orderId: order.id,
            cashierId: currentUser.id,
            cashierName: currentUser.fullName,
            method: paymentMethod,
            amountPaid: toDecimal(order.remaining),
          })),
        });
      }

      await tx.order.updateMany({
        where: {
          id: {
            in: orders.map((order) => order.id),
          },
        },
        data: {
          status: "PAID",
          closedAt,
        },
      });

      await closeSettledTableChecks(
        tx,
        orders.map((order) => order.tableCheckId),
        closedAt,
      );

      await tx.paymentRequest.updateMany({
        where: {
          tableId,
          status: { in: ["PENDING", "PARTIALLY_MATCHED"] },
        },
        data: { status: "CANCELLED" },
      });
      await tx.paymentDeferral.updateMany({
        where: { tableId, resolvedAt: null },
        data: { resolvedAt: closedAt },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: currentUser.id,
          action: "TABLE_PAYMENT_RECORDED",
          entityType: "Table",
          entityId: tableId,
          newValue: {
            method: paymentMethod,
            orderIds: orders.map((order) => order.id),
            amount: amountDue.toNumber(),
          },
        },
      });

      return { status: "payment_saved", orderCount: orders.length } as const;
    });

    paymentStatus = result.status;
    if (result.status === "payment_saved") {
      refreshCashierTableViews();
      const posthog = getPostHogClient();
      if (posthog) {
        posthog.capture({
          distinctId: currentUser.id,
          event: "table_orders_paid_from_cashier",
          properties: {
            payment_method: paymentMethod,
            order_count: result.orderCount,
            cashier_role: currentUser.role,
          },
        });
        await posthog.flush();
      }
    }
  } catch (error) {
    console.error("Failed to pay open table orders:", error);
    paymentStatus = "payment_failed";
  }

  redirect(`/cashier?paymentStatus=${paymentStatus}`);
}

export async function transferOpenTableServiceFromCashier(formData: FormData) {
  await requirePermission(PERMISSIONS.ORDER_MANAGE);
  const sourceTableId = String(formData.get("sourceTableId") ?? "").trim();
  const targetTableId = String(formData.get("targetTableId") ?? "").trim();
  let transferStatus = "table_moved";

  try {
    await transferOpenTableService({ sourceTableId, targetTableId });
    refreshCashierTableViews();
  } catch (error) {
    console.error("Failed to transfer open table service:", error);
    transferStatus = "table_move_failed";
  }

  redirect(`/cashier?transferStatus=${transferStatus}`);
}
