import { requirePermission } from "@/lib/auth/require-permission";
import { PERMISSIONS } from "@/lib/auth/permissions";
import CustomerFulfillmentBoard from "@/components/cashier/CustomerFulfillmentBoard";
import CustomerCheckoutReview from "@/components/cashier/CustomerCheckoutReview";
import PaymentReceiptReview from "@/components/admin/PaymentReceiptReview";
import CashierV1Review from "@/components/cashier/v1/CashierV1Review";
import { getV1Review } from "@/lib/cashier/v1/queries";
export default async function PaymentReviewPage() {
  const actor = await requirePermission(PERMISSIONS.PAYMENT_RECEIPT_MANAGE);
  return (
    <>
      <CashierV1Review initial={await getV1Review(actor)} />
      <CustomerCheckoutReview admin />
      <PaymentReceiptReview />
      <CustomerFulfillmentBoard />
    </>
  );
}
