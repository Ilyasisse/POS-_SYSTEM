import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { authorizeApiAny } from "@/lib/auth/api-authorization";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { ModifierSelectionError } from "@/lib/orders/modifier-selection-validation";
import { OrderPreparationError } from "@/lib/orders/prepare-cashier-order";
import { CashierV1Error, type V1Actor } from "./domain";

export async function v1Api(run: (actor: V1Actor) => Promise<unknown>) {
  const auth = await authorizeApiAny([
    PERMISSIONS.PAYMENT_TAKE,
    PERMISSIONS.PAYMENT_RECEIPT_MANAGE,
  ]);
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json(await run(auth.user), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof CashierV1Error || error instanceof OrderPreparationError)
      return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof ZodError)
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Invalid request." },
        { status: 400 },
      );
    if (error instanceof ModifierSelectionError || error instanceof SyntaxError)
      return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("Cashier V1 request failed:", error);
    return NextResponse.json(
      { error: "The request could not be completed. Refresh and try again." },
      { status: 500 },
    );
  }
}
