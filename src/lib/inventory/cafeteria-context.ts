import type { Prisma } from "@prisma/client";

export class InventoryAccessError extends Error {}

/** Must run on the same transaction/connection as all subsequent inventory writes. */
export async function configureInventoryCafeteria(
  tx: Prisma.TransactionClient,
  actorId: string,
  supplyId: string,
) {
  const [ownership] = await tx.$queryRaw<
    {
      hasCafeteria: boolean;
      actorCafeteria: string | null;
      supplyCafeteria: string | null;
    }[]
  >`
    SELECT to_jsonb(staff) ? 'cafeteriaId' OR to_jsonb(supply) ? 'cafeteriaId' AS "hasCafeteria",
           to_jsonb(staff)->>'cafeteriaId' AS "actorCafeteria",
           to_jsonb(supply)->>'cafeteriaId' AS "supplyCafeteria"
    FROM public."Staff" staff CROSS JOIN public."InventorySupply" supply
    WHERE staff.id = ${actorId} AND supply.id = ${supplyId}
  `;
  if (!ownership) throw new InventoryAccessError("This supply is no longer available.");
  const { actorCafeteria, supplyCafeteria } = ownership;
  // The repository's original single-cafeteria schema has neither column.
  // JSON extraction also lets its migrations and fixtures keep working.
  if (!ownership.hasCafeteria && actorCafeteria === null && supplyCafeteria === null) return null;
  if (!actorCafeteria || actorCafeteria !== supplyCafeteria)
    throw new InventoryAccessError("This supply is not available in your cafeteria.");
  await tx.$queryRaw`SELECT set_config('app.cafeteria_id', ${actorCafeteria}, true)`;
  return actorCafeteria;
}

/** Resolve ownership before a supply exists; keep this context transaction-local. */
export async function configureSupplyCreationCafeteria(
  tx: Prisma.TransactionClient,
  actorId: string,
) {
  const [staff] = await tx.$queryRaw<{ hasCafeteria: boolean; cafeteriaId: string | null }[]>`
    SELECT to_jsonb(staff) ? 'cafeteriaId' AS "hasCafeteria",
           to_jsonb(staff)->>'cafeteriaId' AS "cafeteriaId"
    FROM public."Staff" staff
    WHERE staff.id = ${actorId}
  `;
  if (!staff)
    throw new InventoryAccessError("Your staff account is no longer available. Sign in again.");
  // Older single-cafeteria databases have no ownership column.
  if (!staff.hasCafeteria) return null;
  if (!staff.cafeteriaId)
    throw new InventoryAccessError(
      "Your staff account has no cafeteria assigned. Contact an administrator.",
    );
  await tx.$queryRaw`SELECT set_config('app.cafeteria_id', ${staff.cafeteriaId}, true)`;
  return staff.cafeteriaId;
}

export async function inventoryCafeteriaScope(tx: Prisma.TransactionClient, actorId: string) {
  const cafeteriaId = await configureSupplyCreationCafeteria(tx, actorId);
  if (!cafeteriaId) return { cafeteriaId, supplies: {} };
  const owned = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM public."InventorySupply" supply
    WHERE to_jsonb(supply)->>'cafeteriaId' = ${cafeteriaId}
  `;
  return { cafeteriaId, supplies: { id: { in: owned.map(({ id }) => id) } } };
}

/** Lock in ID order before reading modes or deciding whether to mutate stock. */
export async function lockInventorySupplies(tx: Prisma.TransactionClient, ids: string[]) {
  if (!ids.length) return;
  await tx.$queryRaw`
    SELECT id FROM public."InventorySupply"
    WHERE id = ANY(${ids}::text[])
    ORDER BY id FOR UPDATE
  `;
}

/** Customer checkout uses the persisted order as the actor's cafeteria scope. */
export async function configureOrderSupplyCafeteria(
  tx: Prisma.TransactionClient,
  orderId: string,
  supplyId: string,
) {
  const [scope] = await tx.$queryRaw<
    { orderCafeteria: string | null; supplyCafeteria: string | null }[]
  >`
    SELECT to_jsonb(o)->>'cafeteriaId' AS "orderCafeteria",
           to_jsonb(s)->>'cafeteriaId' AS "supplyCafeteria"
    FROM public."Order" o CROSS JOIN public."InventorySupply" s
    WHERE o.id = ${orderId} AND s.id = ${supplyId}
  `;
  if (!scope || scope.orderCafeteria !== scope.supplyCafeteria) {
    throw new InventoryAccessError("This recipe supply is not available in the order's cafeteria.");
  }
  if (scope.supplyCafeteria) {
    await tx.$queryRaw`SELECT set_config('app.cafeteria_id', ${scope.supplyCafeteria}, true)`;
  }
}
