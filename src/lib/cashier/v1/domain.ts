import { createHash } from "node:crypto";
import { Prisma, type UserRole } from "@prisma/client";
import { z } from "zod";
import { getCashierBusinessDayRange } from "@/lib/cashier/cashier-business-day";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";

export type V1Actor = { id: string; fullName: string; role: UserRole };

export class CashierV1Error extends Error {
  constructor(
    message: string,
    public readonly status = 400,
  ) {
    super(message);
  }
}

export const v1SubmissionSchema = z.object({
  submissionKey: z.uuid(),
  notes: z.string().trim().max(2000).default(""),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        qty: z.number().int().positive(),
        assignedBaristaId: z.string().min(1).nullable().optional(),
        modifiers: z
          .array(
            z.object({
              modifierId: z.string().min(1),
              qty: z.number().int().positive().default(1),
            }),
          )
          .default([]),
      }),
    )
    .min(1),
});
export type V1Submission = z.infer<typeof v1SubmissionSchema>;

export function submissionHash(input: V1Submission) {
  return createHash("sha256")
    .update(JSON.stringify({ notes: input.notes, items: input.items }))
    .digest("hex");
}

export function getV1BusinessDay(now = new Date()) {
  const range = getCashierBusinessDayRange(now);
  return { ...range, isOpen: now >= range.start && now < range.end };
}

export function amountCents(value: Prisma.Decimal | string | number) {
  const cents = new Prisma.Decimal(value).mul(100);
  if (!cents.isInteger() || !cents.isFinite() || !cents.abs().lte(Number.MAX_SAFE_INTEGER)) {
    throw new CashierV1Error("Invalid monetary amount.");
  }
  return cents.toNumber();
}

export function outstandingCents(order: {
  total: Prisma.Decimal | string | number;
  payments: Array<{ amountPaid: Prisma.Decimal | string | number }>;
}) {
  return Math.max(
    0,
    amountCents(order.total) -
      order.payments.reduce((sum, payment) => sum + amountCents(payment.amountPaid), 0),
  );
}

export function canManageV1(actor: V1Actor) {
  return hasPermission(actor, PERMISSIONS.PAYMENT_RECEIPT_MANAGE);
}

export function assertV1OrderAccess(actor: V1Actor, order: { cashierId: string | null }) {
  if (
    !canManageV1(actor) &&
    (!hasPermission(actor, PERMISSIONS.PAYMENT_TAKE) || order.cashierId !== actor.id)
  ) {
    throw new CashierV1Error("This order belongs to another cashier.", 403);
  }
}
