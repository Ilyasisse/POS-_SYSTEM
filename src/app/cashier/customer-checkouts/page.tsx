import { requirePermission } from "@/lib/auth/require-permission";
import { PERMISSIONS } from "@/lib/auth/permissions";
import CustomerFulfillmentBoard from "@/components/cashier/customer-checkouts/CustomerFulfillmentBoard";
import CustomerCheckoutReview from "@/components/cashier/customer-checkouts/CustomerCheckoutReview";

export default async function CustomerCheckoutReviewPage() {
  await requirePermission(PERMISSIONS.PAYMENT_TAKE);
  return (
    <>
      <CustomerCheckoutReview />
      <CustomerFulfillmentBoard />
    </>
  );
}
