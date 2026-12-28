import type { InventorySupply, Prisma } from "@prisma/client";

export function recordSupplyUsage(
  tx: Prisma.TransactionClient,
  supply: Pick<
    InventorySupply,
    "id" | "name" | "unit" | "canonicalUnit" | "quantityCoverage" | "standardUnitCost"
  >,
  input: {
    id?: string;
    delta: Prisma.Decimal;
    reason: "TAKEN" | "RECIPE_USAGE";
    note: string;
    actorUserId?: string | null;
    sourceId?: string | null;
    occurredAt?: Date;
  },
) {
  return tx.inventoryMovement.create({
    data: {
      ...(input.id && { id: input.id }),
      supplyId: supply.id,
      itemName: `${supply.name} (${supply.unit})`,
      itemType: "Supply",
      affectsStock: false,
      delta: input.delta,
      quantityBefore: null,
      quantityAfter: null,
      canonicalUnit: supply.canonicalUnit,
      dataCoverage: supply.standardUnitCost == null ? "MISSING_COST" : supply.quantityCoverage,
      standardUnitCostSnapshot: supply.standardUnitCost,
      reason: input.reason,
      note: input.note,
      actorUserId: input.actorUserId,
      sourceId: input.sourceId,
      occurredAt: input.occurredAt ?? new Date(),
    },
  });
}
