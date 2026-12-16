import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  amountCents,
  assertV1OrderAccess,
  canManageV1,
  CashierV1Error,
  outstandingCents,
  type V1Actor,
} from "./domain";

export async function assignCashierV1Receipt(
  input: {
    orderId: string;
    receiptId: string;
    actor: V1Actor;
    reason?: string;
  },
  db: PrismaClient = prisma,
) {
  return db.$transaction(
    async (tx) => {
      // Every direct assignment/reversal locks receipt first, then order.
      // V2 and customer checkout claims also serialize on the same receipt row.
      await tx.$queryRaw`SELECT "id" FROM "MobileMoneyReceipt" WHERE "id" = ${input.receiptId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${input.orderId} FOR UPDATE`;
      const [order, receipt] = await Promise.all([
        tx.order.findUnique({
          where: { id: input.orderId },
          include: { payments: true, cashier: { select: { fullName: true } } },
        }),
        tx.mobileMoneyReceipt.findUnique({
          where: { id: input.receiptId },
          include: { customerCheckout: { select: { id: true } } },
        }),
      ]);
      if (!order?.isCashierV1 || !receipt)
        throw new CashierV1Error("Order or receipt not found.", 404);
      assertV1OrderAccess(input.actor, order);
      if (
        receipt.status === "ASSIGNED" &&
        receipt.assignedOrderId === order.id &&
        order.status === "PAID" &&
        order.payments.some((p) => p.mobileMoneyReceiptId === receipt.id)
      ) {
        return {
          orderId: order.id,
          paidAmount: receipt.amount!.toFixed(2),
          remainingAmount: "0.00",
        };
      }
      if (order.status !== "OPEN") throw new CashierV1Error("This order is no longer unpaid.", 409);
      if (
        receipt.status !== "AVAILABLE" ||
        receipt.direction !== "INCOMING" ||
        receipt.assignedOrderId ||
        receipt.assignedPaymentRequestId ||
        receipt.customerCheckout
      ) {
        throw new CashierV1Error(
          "This transfer is no longer unassigned. Refresh and choose another transfer.",
          409,
        );
      }
      if (
        receipt.method !== "GOLIS" ||
        receipt.currency !== "USD" ||
        !receipt.providerReference ||
        !receipt.amount
      ) {
        throw new CashierV1Error("This receipt requires management review.");
      }
      const due = outstandingCents(order);
      if (due <= 0 || amountCents(receipt.amount) !== due)
        throw new CashierV1Error("The transfer must exactly match the order amount due.");
      const now = new Date();
      const claim = await tx.mobileMoneyReceipt.updateMany({
        where: {
          id: receipt.id,
          status: "AVAILABLE",
          assignedOrderId: null,
          assignedPaymentRequestId: null,
        },
        data: {
          status: "ASSIGNED",
          assignedOrderId: order.id,
          assignedByUserId: input.actor.id,
          assignedByName: input.actor.fullName,
          assignedAt: now,
        },
      });
      if (claim.count !== 1)
        throw new CashierV1Error("Another cashier assigned this transfer first.", 409);
      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          cashierId: order.cashierId,
          cashierName: order.cashier?.fullName ?? input.actor.fullName,
          method: receipt.method,
          amountPaid: receipt.amount,
          reference: [receipt.providerReference, order.id, receipt.id].join(":"),
          payerName: receipt.counterpartyLabel,
          mobileMoneyReceiptId: receipt.id,
          createdAt: receipt.transactionAt ?? now,
        },
      });
      await tx.order.update({ where: { id: order.id }, data: { status: "PAID", closedAt: now } });
      await tx.auditLog.create({
        data: {
          actorUserId: input.actor.id,
          action: "cashier_v1.receipt_assigned",
          entityType: "MobileMoneyReceipt",
          entityId: receipt.id,
          relatedEntityType: "Order",
          relatedEntityId: order.id,
          reason: input.reason?.trim() || null,
          previousValue: { status: receipt.status, orderId: null },
          newValue: {
            orderId: order.id,
            orderNumber: order.orderNumber,
            cashierId: order.cashierId,
            paymentId: payment.id,
            amount: receipt.amount.toFixed(2),
            reference: receipt.providerReference,
            assignedAt: now.toISOString(),
          },
        },
      });
      return { orderId: order.id, paidAmount: receipt.amount.toFixed(2), remainingAmount: "0.00" };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 10000 },
  );
}

export async function reverseCashierV1Receipt(
  input: {
    receiptId: string;
    expectedOrderId: string;
    actor: V1Actor;
    reason: string;
  },
  db: PrismaClient = prisma,
) {
  if (!canManageV1(input.actor)) throw new CashierV1Error("Forbidden.", 403);
  const reason = input.reason.trim();
  if (reason.length < 5)
    throw new CashierV1Error("Enter a correction reason of at least 5 characters.");
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "MobileMoneyReceipt" WHERE "id" = ${input.receiptId} FOR UPDATE`;
      const receipt = await tx.mobileMoneyReceipt.findUnique({
        where: { id: input.receiptId },
        include: { payments: true },
      });
      if (
        !receipt ||
        receipt.status !== "ASSIGNED" ||
        receipt.assignedOrderId !== input.expectedOrderId
      ) {
        throw new CashierV1Error("The assignment has changed. Refresh before correcting it.", 409);
      }
      await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${input.expectedOrderId} FOR UPDATE`;
      const order = await tx.order.findUnique({
        where: { id: input.expectedOrderId },
        include: { payments: true },
      });
      if (!order?.isCashierV1 || order.status !== "PAID")
        throw new CashierV1Error("This order cannot be reopened.", 409);
      const snapshots = receipt.payments.map((p) => ({
        id: p.id,
        orderId: p.orderId,
        cashierId: p.cashierId,
        cashierName: p.cashierName,
        method: p.method,
        amountPaid: p.amountPaid.toFixed(2),
        reference: p.reference,
        payerName: p.payerName,
        payerPhone: p.payerPhone,
        createdAt: p.createdAt.toISOString(),
      }));
      if (!snapshots.length || snapshots.some((p) => p.orderId !== order.id))
        throw new CashierV1Error("This allocation requires management investigation.", 409);
      await tx.payment.deleteMany({
        where: { mobileMoneyReceiptId: receipt.id, orderId: order.id },
      });
      await tx.order.update({ where: { id: order.id }, data: { status: "OPEN", closedAt: null } });
      const available = await tx.mobileMoneyReceipt.update({
        where: { id: receipt.id },
        data: {
          status: "AVAILABLE",
          assignedOrderId: null,
          assignedByUserId: null,
          assignedByName: null,
          assignedAt: null,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: input.actor.id,
          action: "cashier_v1.assignment_reversed",
          entityType: "MobileMoneyReceipt",
          entityId: receipt.id,
          relatedEntityType: "Order",
          relatedEntityId: order.id,
          reason,
          previousValue: {
            orderId: order.id,
            orderNumber: order.orderNumber,
            cashierId: order.cashierId,
            amount: receipt.amount?.toFixed(2),
            reference: receipt.providerReference,
            assignedByUserId: receipt.assignedByUserId,
            assignedAt: receipt.assignedAt?.toISOString(),
            payments: snapshots,
          },
          newValue: {
            status: "AVAILABLE",
            orderId: null,
            reopenedOrderId: order.id,
            cashierId: order.cashierId,
          },
        },
      });
      return available;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 10000 },
  );
}
