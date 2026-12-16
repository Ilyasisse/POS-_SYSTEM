import { requirePermission } from "@/lib/auth/require-permission";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { getV1Workspace } from "@/lib/cashier/v1/queries";
import CashierV1Home from "@/components/cashier/v1/CashierV1Home";
export const dynamic = "force-dynamic";
export default async function Page() {
  const actor = await requirePermission(PERMISSIONS.PAYMENT_TAKE);
  return (
    <CashierV1Home initial={await getV1Workspace(actor, true)} cashierName={actor.fullName} older />
  );
}
