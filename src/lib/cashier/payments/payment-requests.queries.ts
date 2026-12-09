import "server-only";
import { prisma } from "@/lib/prisma";
import { calculateOutstandingBalance } from "@/lib/payments/payment-balance.calculations";

/** The route authenticates PAYMENT_TAKE; this query keeps the batch scoped to that cashier. */
export async function getCashierPaymentRequests(batchKey: string, cashierId: string) {
  const requests = await prisma.paymentRequest.findMany({
    where: { batchKey, cashierId },
    orderBy: { lineIndex: "asc" },
    include: { payments: { select: { amountPaid: true } } },
  });
  return requests.map((item) => {
    const paidAmount = item.payments.reduce((sum, payment) => sum + Number(payment.amountPaid), 0);
    return {
      id: item.id,
      payerName: item.payerName,
      payerPhone: item.payerPhone,
      amount: Number(item.expectedAmount),
      paidAmount,
      remainingAmount: calculateOutstandingBalance(Number(item.expectedAmount), paidAmount),
      method: item.method,
      status: item.status,
      reference: item.providerReference,
    };
  });
}
