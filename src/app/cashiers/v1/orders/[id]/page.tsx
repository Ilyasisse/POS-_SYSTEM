import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/require-permission";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { getV1Order, getV1AvailableReceipts } from "@/lib/cashier/v1/queries";
import { CashierV1Error } from "@/lib/cashier/v1/domain";
import CashierV1Order from "@/components/cashier/v1/CashierV1Order";
export const dynamic = "force-dynamic";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string }>;
}) {
  const actor = await requirePermission(PERMISSIONS.PAYMENT_TAKE);
  const { id } = await params;
  const from = (await searchParams).from === "older" ? "/cashiers/v1/older" : "/cashiers/v1";
  const order = await getV1Order(id, actor).catch((error: unknown) => {
    if (error instanceof CashierV1Error && [403, 404].includes(error.status)) notFound();
    throw error;
  });
  return (
    <CashierV1Order
      initialOrder={order}
      initialReceipts={await getV1AvailableReceipts()}
      returnTo={from}
    />
  );
}
