import { z } from "zod";
import { v1Api } from "@/lib/cashier/v1/api";
import { assignCashierV1Receipt } from "@/lib/cashier/v1/payments";
const schema = z.object({ receiptId: z.string().min(1), reason: z.string().trim().optional() });
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return v1Api(async (actor) => {
    const body = schema.parse(await request.json());
    return {
      ok: true,
      ...(await assignCashierV1Receipt({ ...body, orderId: (await context.params).id, actor })),
    };
  });
}
