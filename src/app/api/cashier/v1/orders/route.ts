import { v1Api } from "@/lib/cashier/v1/api";
import { v1SubmissionSchema } from "@/lib/cashier/v1/domain";
import { submitCashierV1Order } from "@/lib/cashier/v1/orders";
import { getV1Workspace } from "@/lib/cashier/v1/queries";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return v1Api((actor) =>
    getV1Workspace(actor, new URL(request.url).searchParams.get("older") === "1"),
  );
}
export async function POST(request: Request) {
  return v1Api(async (actor) => {
    const order = await submitCashierV1Order(v1SubmissionSchema.parse(await request.json()), actor);
    return {
      ok: true,
      order: { id: order.id, orderNumber: order.orderNumber, total: order.total.toFixed(2) },
    };
  });
}
