import {
  Prisma,
  type CanonicalUnit,
  type InventoryDataCoverage,
} from "@prisma/client";

const ZERO = new Prisma.Decimal(0);
const QUANTITY_SCALE = 6;
export const COST_SCALE = 6;

export type DecimalInput = Prisma.Decimal | string | number;

// Validates and rounds non-negative decimals, with optional zero rejection and precision.
export function validateDecimal(
  value: DecimalInput,
  { field = "Quantity", allowZero = true, scale = QUANTITY_SCALE } = {},
) {
  let decimal: Prisma.Decimal;
  try {
    decimal = new Prisma.Decimal(value).toDecimalPlaces(
      scale,
      Prisma.Decimal.ROUND_HALF_UP,
    );
  } catch {
    throw new Error(`${field} must be a valid decimal quantity.`);
  }
  if (!decimal.isFinite() || decimal.isNegative()) {
    throw new Error(`${field} must be zero or greater.`);
  }
  if (!allowZero && decimal.isZero()) {
    throw new Error(`${field} must be greater than zero.`);
  }
  return decimal;
}

// Converts canonical inventory units into human-readable display labels.
export function canonicalUnitLabel(unit: CanonicalUnit | null) {
  if (unit === "GRAM") return "g";
  if (unit === "MILLILITRE") return "ml";
  if (unit === "PIECE") return "piece";
  return "unmapped unit";
}

export type LegacyUnitConversion = {
  canonicalUnit: CanonicalUnit | null;
  factor: Prisma.Decimal;
  coverage: InventoryDataCoverage;
};

// Maps legacy inventory units to canonical units, conversion factors, and coverage status.
export function classifyLegacyUnit(unit: string): LegacyUnitConversion {
  const normalized = unit.trim().toLowerCase();
  if (["g", "gm", "gram", "grams"].includes(normalized)) {
    return {
      canonicalUnit: "GRAM",
      factor: new Prisma.Decimal(1),
      coverage: "COMPLETE",
    };
  }
  if (["kg", "kilogram", "kilograms"].includes(normalized)) {
    return {
      canonicalUnit: "GRAM",
      factor: new Prisma.Decimal(1000),
      coverage: "COMPLETE",
    };
  }
  if (
    ["ml", "milliliter", "milliliters", "millilitre", "millilitres"].includes(
      normalized,
    )
  ) {
    return {
      canonicalUnit: "MILLILITRE",
      factor: new Prisma.Decimal(1),
      coverage: "COMPLETE",
    };
  }
  if (["l", "liter", "liters", "litre", "litres"].includes(normalized)) {
    return {
      canonicalUnit: "MILLILITRE",
      factor: new Prisma.Decimal(1000),
      coverage: "COMPLETE",
    };
  }
  if (
    ["piece", "pieces", "pc", "pcs", "unit", "units", "each"].includes(
      normalized,
    )
  ) {
    return {
      canonicalUnit: "PIECE",
      factor: new Prisma.Decimal(1),
      coverage: "COMPLETE",
    };
  }
  return {
    canonicalUnit: null,
    factor: new Prisma.Decimal(1),
    coverage: "LEGACY_INCOMPLETE",
  };
}

// Please review for removal. This helper appears to be used only in tests and converts legacy measurement units.
export function convertLegacyQuantity(quantity: DecimalInput, unit: string) {
  const conversion = classifyLegacyUnit(unit);
  return {
    ...conversion,
    quantity: validateDecimal(quantity).mul(conversion.factor),
  };
}

// Converts purchased units into the quantity tracked in inventory.
export function convertPurchaseQuantity(
  purchasedQuantity: DecimalInput,
  canonicalQuantityPerPurchaseUnit: DecimalInput,
) {
  return validateDecimal(purchasedQuantity, { field: "Purchased quantity", allowZero: false })
    .mul(
      validateDecimal(canonicalQuantityPerPurchaseUnit, {
        field: "Purchase-unit conversion",
        allowZero: false,
      }),
    )
    .toDecimalPlaces(QUANTITY_SCALE, Prisma.Decimal.ROUND_HALF_UP);
}

export function calculateRecipeStandardCost(
  yieldQuantity: DecimalInput,
  ingredients: readonly {
    quantity: DecimalInput;
    standardUnitCost: DecimalInput | null;
  }[],
) {
  const recipeYield = validateDecimal(yieldQuantity, {
    field: "Recipe yield",
    allowZero: false,
  });
  if (ingredients.some((ingredient) => ingredient.standardUnitCost == null)) {
    return { unitCost: null, coverage: "MISSING_COST" as const };
  }
  const total = ingredients.reduce(
    (sum, ingredient) =>
      sum.add(
        validateDecimal(ingredient.quantity, {
          field: "Ingredient quantity",
          allowZero: false,
        }).mul(
          validateDecimal(ingredient.standardUnitCost!, {
            field: "Ingredient cost",
            scale: COST_SCALE,
          }),
        ),
      ),
    ZERO,
  );
  return {
    unitCost: total
      .div(recipeYield)
      .toDecimalPlaces(COST_SCALE, Prisma.Decimal.ROUND_HALF_UP),
    coverage: "COMPLETE" as const,
  };
}

export function selectEffectiveRecipe<
  T extends {
    effectiveFrom: Date;
    effectiveTo: Date | null;
    isActive: boolean;
  },
>(versions: readonly T[], at: Date) {
  return (
    versions
      .filter(
        (version) =>
          version.isActive &&
          version.effectiveFrom <= at &&
          (version.effectiveTo == null || version.effectiveTo > at),
      )
      .sort(
        (a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime(),
      )[0] ?? null
  );
}

export function snapshotInventoryCost(
  recipe: {
    id: string;
    standardCost: Prisma.Decimal | null;
    costCoverage: InventoryDataCoverage;
  } | null,
  productCost: Prisma.Decimal | null,
) {
  if (recipe) {
    return recipe.standardCost != null && recipe.costCoverage === "COMPLETE"
      ? {
          unitCostSnapshot: recipe.standardCost,
          costSnapshotSource: "RECIPE_STANDARD" as const,
          recipeVersionId: recipe.id,
        }
      : {
          unitCostSnapshot: null,
          costSnapshotSource: null,
          recipeVersionId: recipe.id,
        };
  }
  if (productCost != null) {
    return {
      unitCostSnapshot: productCost,
      costSnapshotSource: "PRODUCT_STANDARD" as const,
      recipeVersionId: null,
    };
  }
  return {
    unitCostSnapshot: null,
    costSnapshotSource: null,
    recipeVersionId: null,
  };
}

export function calculateCountVariance(
  expected: DecimalInput,
  physical: DecimalInput,
) {
  return validateDecimal(physical, { field: "Physical quantity" })
    .sub(validateDecimal(expected, { field: "Expected quantity" }))
    .toDecimalPlaces(QUANTITY_SCALE, Prisma.Decimal.ROUND_HALF_UP);
}

export function inventoryValue(
  quantity: DecimalInput,
  unitCost: DecimalInput | null,
) {
  if (unitCost == null) return null;
  return validateDecimal(quantity)
    .mul(validateDecimal(unitCost, { field: "Cost", scale: COST_SCALE }))
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}
