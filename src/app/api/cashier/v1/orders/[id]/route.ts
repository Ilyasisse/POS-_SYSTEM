import { v1Api } from "@/lib/cashier/v1/api";
import { getV1AvailableReceipts, getV1Order } from "@/lib/cashier/v1/queries";
export const dynamic = "force-dynamic";
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return v1Api(async (actor) => ({
    order: await getV1Order((await context.params).id, actor),
    receipts: await getV1AvailableReceipts(),
  }));
}
