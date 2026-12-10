import "server-only";
import { prisma } from "@/lib/prisma";

/** Called after payment-receipt authorization by the existing review endpoint. */
export async function getCustomerCheckoutReview(checkoutPage: number) {
  const [checkouts, receipts] = await Promise.all([
    prisma.customerCheckout.findMany({
      where: {
        status: {
          in: ["PENDING", "REVIEW", "EXPIRED", "PAYMENT_RECEIVED", "NEEDS_HELP"],
        },
      },
      orderBy: { createdAt: "asc" },
      skip: checkoutPage * 100,
      take: 101,
      select: {
        id: true,
        customerName: true,
        payerPhone: true,
        amount: true,
        status: true,
        receiptId: true,
        createdAt: true,
        expiresAt: true,
      },
    }),
    prisma.mobileMoneyReceipt.findMany({
      where: {
        status: "AVAILABLE",
        direction: "INCOMING",
        method: "GOLIS",
        amount: { not: null },
        assignedPaymentRequestId: null,
      },
      orderBy: { receivedAt: "asc" },
      take: 100,
      select: {
        id: true,
        amount: true,
        providerReference: true,
        counterpartyLabel: true,
        counterpartyIdentifiers: true,
        rawMessage: true,
        transactionAt: true,
      },
    }),
  ]);
  return { checkouts, receipts };
}
