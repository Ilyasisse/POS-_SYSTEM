import type { Prisma } from "@prisma/client";
import { CashierV1Error } from "./domain";

/** Resolve ownership on the connection that will save the order and its related records. */
export async function configureV1OrderCafeteria(tx: Prisma.TransactionClient, actorId: string) {
  const [staff] = await tx.$queryRaw<{ hasCafeteria: boolean; cafeteriaId: string | null }[]>`
    SELECT to_jsonb(staff) ? 'cafeteriaId' AS "hasCafeteria",
           to_jsonb(staff)->>'cafeteriaId' AS "cafeteriaId"
    FROM public."Staff" staff
    WHERE staff.id = ${actorId} AND staff."isActive"
  `;
  if (!staff)
    throw new CashierV1Error("Your staff account is no longer available. Sign in again.", 403);
  // The original single-cafeteria schema does not have ownership columns.
  if (!staff.hasCafeteria) return;
  if (!staff.cafeteriaId?.trim())
    throw new CashierV1Error(
      "Your staff account has no cafeteria assigned. Contact an administrator.",
      403,
    );
  await tx.$queryRaw`SELECT set_config('app.cafeteria_id', ${staff.cafeteriaId}, true)`;
}
