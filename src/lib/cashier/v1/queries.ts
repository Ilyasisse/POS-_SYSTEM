import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  assertV1OrderAccess,
  canManageV1,
  CashierV1Error,
  getV1BusinessDay,
  outstandingCents,
  type V1Actor,
} from "./domain";
import type { V1OrderSummary, V1ReceiptSummary, V1Workspace } from "./contracts";

const orderInclude = {
  cashier: { select: { fullName: true } },
  payments: { select: { amountPaid: true } },
  orderItems: { include: { modifiers: true }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.OrderInclude;
type OrderRecord = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;
function mapOrder(order: OrderRecord): V1OrderSummary {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    cashierId: order.cashierId,
    cashierName: order.cashier?.fullName ?? "Unknown cashier",
    createdAt: order.createdAt.toISOString(),
    total: order.total.toFixed(2),
    amountDue: (outstandingCents(order) / 100).toFixed(2),
    status: order.status,
    notes: order.notes,
    items: order.orderItems.map((item) => ({
      id: item.id,
      name: item.productName,
      qty: item.qty,
      modifiers: item.modifiers.map((modifier) => modifier.qty + "× " + modifier.modifierName),
    })),
  };
}

export async function getV1Order(id: string, actor: V1Actor) {
  const order = await prisma.order.findUnique({ where: { id }, include: orderInclude });
  if (!order?.isCashierV1) throw new CashierV1Error("Order not found.", 404);
  assertV1OrderAccess(actor, order);
  return mapOrder(order);
}

export async function getV1Workspace(actor: V1Actor, older = false): Promise<V1Workspace> {
  const day = getV1BusinessDay();
  const all = await prisma.order.findMany({
    where: { isCashierV1: true, cashierId: actor.id, status: "OPEN" },
    include: orderInclude,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const orders = all
    .filter((order) =>
      older
        ? order.createdAt < day.start
        : order.createdAt >= day.start && order.createdAt < day.end,
    )
    .map(mapOrder);
  const due = orders.reduce((sum, order) => sum + Math.round(Number(order.amountDue) * 100), 0);
  return {
    orders,
    balance: due ? (-due / 100).toFixed(2) : "0.00",
    olderCount: all.filter((order) => order.createdAt < day.start).length,
    isOpen: day.isOpen,
    businessDayStart: day.start.toISOString(),
    businessDayEnd: day.end.toISOString(),
  };
}

const receiptInclude = {
  assignedOrder: { include: { cashier: { select: { fullName: true } } } },
} satisfies Prisma.MobileMoneyReceiptInclude;
type ReceiptRecord = Prisma.MobileMoneyReceiptGetPayload<{ include: typeof receiptInclude }>;
function mapReceipt(receipt: ReceiptRecord): V1ReceiptSummary {
  return {
    id: receipt.id,
    amount: receipt.amount!.toFixed(2),
    senderName: receipt.counterpartyLabel,
    identifiers: Array.isArray(receipt.counterpartyIdentifiers)
      ? receipt.counterpartyIdentifiers.filter((id): id is string => typeof id === "string")
      : [],
    reference: receipt.providerReference,
    transactionAt: receipt.transactionAt?.toISOString() ?? null,
    receivedAt: receipt.receivedAt.toISOString(),
    assignedByName: receipt.assignedByName,
    assignedAt: receipt.assignedAt?.toISOString() ?? null,
    assignedOrder: receipt.assignedOrder
      ? {
          id: receipt.assignedOrder.id,
          orderNumber: receipt.assignedOrder.orderNumber,
          cashierName: receipt.assignedOrder.cashier?.fullName ?? "Unknown cashier",
        }
      : null,
  };
}

export async function getV1AvailableReceipts() {
  const receipts = await prisma.mobileMoneyReceipt.findMany({
    where: {
      status: "AVAILABLE",
      direction: "INCOMING",
      method: "GOLIS",
      currency: "USD",
      amount: { gt: 0 },
      providerReference: { not: null },
      assignedOrderId: null,
      assignedPaymentRequestId: null,
      customerCheckout: null,
    },
    include: receiptInclude,
    orderBy: [{ transactionAt: "desc" }, { receivedAt: "desc" }, { id: "desc" }],
  });
  return receipts.map(mapReceipt);
}

export async function getV1Review(actor: V1Actor) {
  if (!canManageV1(actor)) throw new CashierV1Error("Forbidden.", 403);
  const [orders, receipts, available, history] = await Promise.all([
    prisma.order.findMany({
      where: { isCashierV1: true, status: "OPEN" },
      include: orderInclude,
      orderBy: { createdAt: "desc" },
    }),
    prisma.mobileMoneyReceipt.findMany({
      where: { assignedOrderId: { not: null } },
      include: receiptInclude,
      orderBy: { assignedAt: "desc" },
    }),
    getV1AvailableReceipts(),
    prisma.auditLog.findMany({
      where: { action: { in: ["cashier_v1.receipt_assigned", "cashier_v1.assignment_reversed"] } },
      include: { actor: { select: { fullName: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
    }),
  ]);
  return {
    orders: orders.map(mapOrder),
    assigned: receipts.map(mapReceipt),
    available,
    history: history.map((event) => {
      const previous =
        event.previousValue &&
        typeof event.previousValue === "object" &&
        !Array.isArray(event.previousValue)
          ? event.previousValue
          : {};
      const current =
        event.newValue && typeof event.newValue === "object" && !Array.isArray(event.newValue)
          ? event.newValue
          : {};
      const details = { ...previous, ...current };
      return {
        orderNumber: typeof details.orderNumber === "number" ? details.orderNumber : null,
        reference: typeof details.reference === "string" ? details.reference : null,
        id: event.id,
        receiptId: event.entityId,
        orderId: event.relatedEntityId,
        action: event.action,
        actor: event.actor?.fullName ?? "Unknown staff",
        reason: event.reason,
        createdAt: event.createdAt.toISOString(),
        previousValue: event.previousValue,
        newValue: event.newValue,
      };
    }),
  };
}
