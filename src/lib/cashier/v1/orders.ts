import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { prepareCashierOrder } from "@/lib/orders/prepare-cashier-order";
import { createKitchenTicketState } from "@/lib/kitchen/kitchen-tickets";
import { deductProductInventoryForSale, sendInventoryAlerts } from "@/lib/inventory/inventory";
import { configureV1OrderCafeteria } from "./cafeteria-context";
import {
  amountCents,
  CashierV1Error,
  getV1BusinessDay,
  submissionHash,
  type V1Actor,
  type V1Submission,
} from "./domain";

function checkRetry(
  order: { cashierId: string | null; v1SubmissionHash: string | null },
  actor: V1Actor,
  hash: string,
) {
  if (order.cashierId !== actor.id || order.v1SubmissionHash !== hash) {
    throw new CashierV1Error("This submission key was already used for a different order.", 409);
  }
}

export async function submitCashierV1Order(
  input: V1Submission,
  actor: V1Actor,
  db: PrismaClient = prisma,
) {
  if (
    !hasPermission(actor, PERMISSIONS.ORDER_CREATE) ||
    !hasPermission(actor, PERMISSIONS.PAYMENT_TAKE)
  ) {
    throw new CashierV1Error("Forbidden.", 403);
  }
  const hash = submissionHash(input);
  const existing = await db.order.findUnique({ where: { v1SubmissionKey: input.submissionKey } });
  if (existing) {
    checkRetry(existing, actor, hash);
    return existing;
  }
  if (!getV1BusinessDay().isOpen)
    throw new CashierV1Error("New orders are closed from 05:00 to 07:00 Nairobi time.", 409);

  const { preparedLines, calculatedTotal, savedOrderItems } = await prepareCashierOrder(
    input.items,
    db,
  );
  if (amountCents(calculatedTotal) <= 0)
    throw new CashierV1Error("The order total must be positive.");

  const result = await db.$transaction(
    async (tx) => {
      await configureV1OrderCafeteria(tx, actor.id);
      // Serialize retries before any stock movement or kitchen state is created.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"cashier-v1:" + input.submissionKey}, 0))::text`;
      const retry = await tx.order.findUnique({ where: { v1SubmissionKey: input.submissionKey } });
      if (retry) {
        checkRetry(retry, actor, hash);
        return { order: retry, alerts: [] };
      }
      if (!getV1BusinessDay().isOpen)
        throw new CashierV1Error("New orders are closed from 05:00 to 07:00 Nairobi time.", 409);
      const order = await tx.order.create({
        data: {
          type: "DINE_IN",
          status: "OPEN",
          isCashierV1: true,
          cashierId: actor.id,
          v1SubmissionKey: input.submissionKey,
          v1SubmissionHash: hash,
          notes: input.notes || null,
          total: new Prisma.Decimal(calculatedTotal),
        },
      });
      await tx.orderItem.createMany({
        data: preparedLines.map((line, index) => ({
          id: savedOrderItems[index].id,
          orderId: order.id,
          productId: line.productId,
          productName: line.productName,
          qty: line.qty,
          unitPrice: new Prisma.Decimal(line.unitPrice),
          lineTotal: new Prisma.Decimal(line.lineTotal),
          ...line.costSnapshot,
          station: line.station,
          assignedUserId: line.assignedBaristaId,
        })),
      });
      const modifiers = preparedLines.flatMap((line, index) =>
        line.modifiers.map((modifier) => ({
          orderItemId: savedOrderItems[index].id,
          modifierId: modifier.optionId,
          modifierName: modifier.optionName,
          qty: modifier.qty,
          price: new Prisma.Decimal(modifier.price),
        })),
      );
      if (modifiers.length) await tx.orderItemModifier.createMany({ data: modifiers });
      await createKitchenTicketState(tx, {
        orderId: order.id,
        lines: preparedLines,
        actorUserId: actor.id,
        ensureTicket: true,
      });
      const alerts = await deductProductInventoryForSale(
        tx,
        preparedLines.map((line) => ({ productId: line.productId, qty: line.qty })),
        order.id,
        actor.id,
      );
      await tx.auditLog.create({
        data: {
          actorUserId: actor.id,
          action: "cashier_v1.order_submitted",
          entityType: "Order",
          entityId: order.id,
          newValue: {
            cashierId: actor.id,
            total: order.total.toFixed(2),
            submissionKey: input.submissionKey,
          },
        },
      });
      return { order, alerts };
    },
    { timeout: 15000, maxWait: 5000 },
  );
  // A delivery failure after commit must never make the client submit a second order.
  try {
    await sendInventoryAlerts(result.alerts);
  } catch (error) {
    console.error("V1 inventory alert delivery failed:", error);
  }
  return result.order;
}
