import { NextResponse } from "next/server";
import { withCafeteria } from "@/lib/cafeteria/context";
import { runSupplierOrderScheduler } from "@/lib/supplier-orders/scheduler-execution";

export const maxDuration = 120;

export async function GET(request: Request) {
  const authorization = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || authorization !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  try {
    // Internal scheduler URLs may use a hosting alias with no cafeteria mapping.
    // Trust only the deployment configuration or the existing hostname resolver.
    const cafeteriaId = process.env.SUPPLIER_ORDER_CRON_CAFETERIA_ID?.trim();
    const result = cafeteriaId
      ? await withCafeteria(cafeteriaId, runSupplierOrderScheduler)
      : await runSupplierOrderScheduler();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error("Scheduled supplier ordering cron failed:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Scheduled ordering failed.",
      },
      { status: 500 },
    );
  }
}
