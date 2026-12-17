import { v1Api } from "@/lib/cashier/v1/api";
import { getV1AvailableReceipts } from "@/lib/cashier/v1/queries";
export const dynamic = "force-dynamic";
export async function GET() {
  return v1Api(async () => ({ receipts: await getV1AvailableReceipts() }));
}
