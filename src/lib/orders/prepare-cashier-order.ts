import { type PrismaClient, type Station } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isProductAvailableForSale } from "@/lib/products/availability";
import { selectEffectiveRecipe, snapshotInventoryCost } from "@/lib/inventory/inventory-domain";
import type { SelectedModifierLine } from "@/lib/types";
import {
  ModifierSelectionError,
  validateModifierSelections,
} from "@/lib/orders/modifier-selection-validation";
type TableOrderItemModifierInput = {
  modifierId: string;
  qty?: number;
};

export type TableOrderItemInput = {
  productId: string;
  qty: number;
  modifiers?: TableOrderItemModifierInput[];
  assignedBaristaId?: string | null;
};

type PreparedLine = {
  productId: string;
  productName: string;
  qty: number;
  station: Station | null;
  assignedBaristaId: string | null;
  assignedBaristaName: string | null;
  unitPrice: number;
  lineTotal: number;
  costSnapshot: ReturnType<typeof snapshotInventoryCost>;
  modifiers: SelectedModifierLine[];
};

type SavedOrderItemForTicket = {
  id: string;
  productName: string;
  qty: number;
  station: Station | null;
  assignedUserId: string | null;
  assignedUserName: string | null;
  modifiers: SelectedModifierLine[];
};

export class OrderPreparationError extends Error {
  constructor(
    message: string,
    public readonly status: number = 400,
  ) {
    super(message);
  }
}
function roundCurrency(value: number) {
  return Math.round(value * 100) / 100;
}
export async function prepareCashierOrder(items: TableOrderItemInput[], db: PrismaClient = prisma) {
  const productIds = [...new Set(items.map((item) => item.productId))];
  const modifierIds = [
    ...new Set(
      items.flatMap((item) =>
        Array.isArray(item.modifiers) ? item.modifiers.map((modifier) => modifier.modifierId) : [],
      ),
    ),
  ];
  const assignedBaristaIds = [
    ...new Set(
      items
        .map((item) => item.assignedBaristaId)
        .filter((value): value is string => Boolean(value)),
    ),
  ];

  const [products, modifierRecords, baristas] = await Promise.all([
    db.product.findMany({
      where: {
        id: { in: productIds },
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        price: true,
        cost: true,
        availableForSale: true,
        availabilityRestoresAt: true,
        recipeVersions: {
          where: { isActive: true },
          select: {
            id: true,
            standardCost: true,
            costCoverage: true,
            effectiveFrom: true,
            effectiveTo: true,
            isActive: true,
          },
        },
        modifiers: {
          where: { modifierGroup: { isActive: true } },
          select: {
            id: true,
            isActive: true,
            modifierGroup: {
              select: {
                id: true,
                name: true,
                isRequired: true,
                minSelect: true,
                maxSelect: true,
                isActive: true,
              },
            },
          },
        },
        category: {
          select: {
            station: true,
          },
        },
      },
    }),
    modifierIds.length > 0
      ? db.modifier.findMany({
          where: {
            id: { in: modifierIds },
            isActive: true,
            modifierGroup: { isActive: true },
          },
          select: {
            id: true,
            name: true,
            price: true,
            modifierGroup: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        })
      : Promise.resolve([]),
    assignedBaristaIds.length > 0
      ? db.staff.findMany({
          where: {
            id: { in: assignedBaristaIds },
            role: "BARISTA",
            isActive: true,
          },
          select: {
            id: true,
            fullName: true,
          },
        })
      : Promise.resolve([]),
  ]);

  const productMap = new Map(products.map((product) => [product.id, product]));
  const modifierMap = new Map(modifierRecords.map((modifier) => [modifier.id, modifier]));
  const baristaMap = new Map(baristas.map((barista) => [barista.id, barista]));

  const preparedLines: PreparedLine[] = [];
  let calculatedTotal = 0;

  for (const item of items) {
    const product = productMap.get(item.productId);

    if (!product) {
      throw new OrderPreparationError(`Product not found or inactive: ${item.productId}`, 400);
    }

    if (!isProductAvailableForSale(product)) {
      throw new OrderPreparationError(`${product.name} is temporarily unavailable.`, 409);
    }

    const qty = Math.max(1, Number(item.qty) || 1);
    const station = product.category?.station ?? null;
    const itemModifiers = Array.isArray(item.modifiers) ? item.modifiers : [];
    const incomingModifierMap = new Map<string, (typeof itemModifiers)[number]>();

    for (const modifier of itemModifiers) {
      if (!incomingModifierMap.has(modifier.modifierId)) {
        incomingModifierMap.set(modifier.modifierId, modifier);
      }
    }

    const uniqueModifierIds = Array.from(incomingModifierMap.keys());

    validateModifierSelections({
      productName: product.name,
      availableOptions: product.modifiers,
      selectedModifierIds: uniqueModifierIds,
    });

    const selectedModifiers: SelectedModifierLine[] = uniqueModifierIds.map((modifierId) => {
      const modifier = modifierMap.get(modifierId);

      if (
        !modifier ||
        !product.modifiers.some((option) => option.id === modifier.id && option.isActive)
      ) {
        throw new ModifierSelectionError(
          `Modifier ${modifierId} is invalid for product ${product.name}.`,
        );
      }

      const incomingModifier = incomingModifierMap.get(modifierId);

      return {
        groupId: modifier.modifierGroup.id,
        groupName: modifier.modifierGroup.name,
        optionId: modifier.id,
        optionName: modifier.name,
        price: roundCurrency(Number(modifier.price)),
        qty: Math.max(1, Number(incomingModifier?.qty) || 1),
      };
    });

    let assignedBaristaId: string | null = null;
    let assignedBaristaName: string | null = null;

    if (station === "BARISTA") {
      if (!item.assignedBaristaId) {
        throw new OrderPreparationError(`Select a barista for ${product.name}.`, 400);
      }

      const barista = baristaMap.get(item.assignedBaristaId);

      if (!barista) {
        throw new OrderPreparationError(`Assigned barista not found for ${product.name}.`, 400);
      }

      assignedBaristaId = barista.id;
      assignedBaristaName = barista.fullName;
    }

    const modifierTotal = selectedModifiers.reduce(
      (sum, modifier) => sum + modifier.price * modifier.qty,
      0,
    );
    const unitPrice = roundCurrency(Number(product.price) + modifierTotal);
    const lineTotal = roundCurrency(unitPrice * qty);

    preparedLines.push({
      productId: product.id,
      productName: product.name,
      qty,
      station,
      assignedBaristaId,
      assignedBaristaName,
      unitPrice,
      lineTotal,
      costSnapshot: snapshotInventoryCost(
        selectEffectiveRecipe(product.recipeVersions, new Date()),
        product.cost,
      ),
      modifiers: selectedModifiers,
    });

    calculatedTotal += lineTotal;
  }

  calculatedTotal = roundCurrency(calculatedTotal);

  const savedOrderItems: SavedOrderItemForTicket[] = preparedLines.map((line) => ({
    id: crypto.randomUUID(),
    productName: line.productName,
    qty: line.qty,
    station: line.station,
    assignedUserId: line.assignedBaristaId,
    assignedUserName: line.assignedBaristaName,
    modifiers: line.modifiers,
  }));

  return { preparedLines, calculatedTotal, savedOrderItems };
}
