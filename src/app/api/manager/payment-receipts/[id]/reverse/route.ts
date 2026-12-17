import { prisma } from "@/lib/prisma";
import { reverseCashierV1Receipt } from "@/lib/cashier/v1/payments";
import { CashierV1Error } from "@/lib/cashier/v1/domain";
import { NextResponse } from "next/server";
import {
  canManagePaymentReceipts,
  currentPaymentReceiptUser,
} from "@/lib/payments/payment-receipt-route-auth";
import { reverseMobileMoneyReceipt } from "@/lib/payments/mobile-money-receipts";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await currentPaymentReceiptUser();
  if (!user || !canManagePaymentReceipts(user)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  try {
    const [{ id }, body] = await Promise.all([
      context.params,
      request.json() as Promise<Record<string, unknown>>,
    ]);
    const receipt = await prisma.mobileMoneyReceipt.findUnique({
      where: { id },
      select: { assignedOrderId: true },
    });
    if (receipt?.assignedOrderId || body.expectedOrderId) {
      await reverseCashierV1Receipt({
        receiptId: id,
        expectedOrderId: String(body.expectedOrderId ?? ""),
        actor: user,
        reason: String(body.reason ?? ""),
      });
      return NextResponse.json({ ok: true });
    }
    await reverseMobileMoneyReceipt({
      receiptId: id,
      actor: user,
      reason: String(body.reason ?? ""),
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "The assignment could not be reversed.",
      },
      { status: error instanceof CashierV1Error ? error.status : 400 },
    );
  }
}
