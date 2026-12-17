import Link from "next/link";
import { requirePermission } from "@/lib/auth/require-permission";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { getV1BusinessDay } from "@/lib/cashier/v1/domain";
import CashierOrderExperience from "@/components/cashier/CashierOrderExperience";
export const dynamic = "force-dynamic";
export default async function Page() {
  await requirePermission(PERMISSIONS.PAYMENT_TAKE);
  if (!getV1BusinessDay().isOpen)
    return (
      <main className="space-y-4 p-6">
        <h1 className="text-2xl font-bold">New orders are closed</h1>
        <p>New Order opens at 07:00 Nairobi time. You can still settle unpaid orders.</p>
        <Link href="/cashiers/v1" className="underline">
          Back to unpaid orders
        </Link>
      </main>
    );
  return <CashierOrderExperience tables={[]} workflow="V1" />;
}
