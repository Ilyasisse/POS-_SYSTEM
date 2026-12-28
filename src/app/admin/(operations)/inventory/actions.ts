"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/require-permission";
import { decimalQuantity } from "@/lib/inventory/inventory-domain";
import {
  classifySupplyUnit,
  supplyInputQuantity,
  supplyEditMapping,
  supplyStockUnit,
  supplyWithdrawalQuantity,
  withdrawalPresetFields,
} from "@/lib/inventory/supply-units";
import { Prisma } from "@prisma/client";
import {
  getInventoryAlertStatus,
  sendInventoryAlerts,
  setProductInventoryLevel,
  setSupplyInventoryLevel,
} from "@/lib/inventory/inventory";

import { inventoryMovementDate } from "@/lib/inventory/movement-date";
import {
  configureInventoryCafeteria,
  configureSupplyCreationCafeteria,
  InventoryAccessError,
  lockInventorySupplies,
} from "@/lib/inventory/cafeteria-context";

// Reads a string field from an inventory form and removes extra spaces.
function getString(formData: FormData, key: string) {
  return String(formData.get(key) || "").trim();
}

// Reads a quantity field as a Decimal; fractional canonical quantities are valid.
function getQuantity(formData: FormData, key: string) {
  return decimalQuantity(String(formData.get(key) ?? "0"), key);
}

// Ensures only admins and managers can change inventory.
async function requireInventoryAccess() {
  return requirePermission(PERMISSIONS.INVENTORY_MANAGE);
}
type SupplyFormField =
  | "trackStock"
  | "lowStockAlertsEnabled"
  | "name"
  | "unit"
  | "stockQty"
  | "lowStockThreshold"
  | "quantity"
  | "movementDate"
  | (typeof withdrawalPresetFields)[number];
export type SupplyFormResult =
  | { ok: true; email?: "sent" | "failed" | "skipped" }
  | { ok: false; error: string; field?: SupplyFormField };

function readSupplyQuantity(
  formData: FormData,
  field: "stockQty" | "lowStockThreshold" | "quantity",
  factor: Prisma.Decimal,
  defaultToZero = false,
) {
  const label = {
    stockQty: "Stock quantity",
    lowStockThreshold: "Low-stock threshold",
    quantity: "Restock quantity",
  }[field];
  const value = getString(formData, field);
  try {
    return {
      ok: true,
      quantity: supplyInputQuantity(defaultToZero && !value ? "0" : value, factor, {
        positive: field === "quantity",
        field: label,
      }),
    } as const;
  } catch (error) {
    return {
      ok: false,
      field,
      error: error instanceof Error ? error.message : "Enter a valid quantity.",
    } as const;
  }
}

function readStockPreferences(formData: FormData, creating = false) {
  const tracking = formData.get("trackStock");
  const alerts = formData.get("lowStockAlertsEnabled");
  if (tracking !== "true" && tracking !== "false" && !(creating && tracking === null)) {
    return { ok: false, field: "trackStock", error: "Choose whether to track stock." } as const;
  }
  const trackStock = tracking !== "false";
  if (alerts !== "true" && alerts !== "false" && !(alerts === null && (creating || !trackStock))) {
    return {
      ok: false,
      field: "lowStockAlertsEnabled",
      error: "Choose whether to send stock emails.",
    } as const;
  }
  if (!trackStock && alerts === "true") {
    return {
      ok: false,
      field: "lowStockAlertsEnabled",
      error: "Email alerts require stock tracking.",
    } as const;
  }
  return { ok: true, trackStock, lowStockAlertsEnabled: trackStock && alerts !== "false" } as const;
}

export async function createSupply(formData: FormData): Promise<SupplyFormResult> {
  const user = await requireInventoryAccess();
  if (user.role !== "ADMIN" && user.role !== "MANAGER") {
    return { ok: false, error: "Only administrators and managers can create supplies." };
  }
  const preferences = readStockPreferences(formData, true);
  if (!preferences.ok) return preferences;
  const { trackStock, lowStockAlertsEnabled } = preferences;
  const name = getString(formData, "name");
  const unit = getString(formData, "unit") || "unit";
  if (!name) return { ok: false, field: "name", error: "Enter a supply name." };

  const mapping = classifySupplyUnit(unit, formData.get("countAsEntered") === "yes");
  if (!mapping.canonicalUnit) {
    return {
      ok: false,
      field: "unit",
      error: "Choose a known unit or confirm that each entered unit counts as one.",
    };
  }

  const stock = trackStock
    ? readSupplyQuantity(formData, "stockQty", mapping.factor, true)
    : ({ ok: true, quantity: new Prisma.Decimal(0) } as const);
  if (!stock.ok) return stock;
  const threshold = trackStock
    ? readSupplyQuantity(formData, "lowStockThreshold", mapping.factor, true)
    : ({ ok: true, quantity: new Prisma.Decimal(0) } as const);
  if (!threshold.ok) return threshold;

  try {
    await prisma.$transaction(async (tx) => {
      const cafeteriaId = await configureSupplyCreationCafeteria(tx, user.id);
      const supply = await tx.inventorySupply.create({
        data: {
          name,
          trackStock,
          lowStockAlertsEnabled,
          unit,
          stockQty: stock.quantity,
          lowStockThreshold: threshold.quantity,
          canonicalUnit: mapping.canonicalUnit,
          quantityCoverage: mapping.coverage,
          inventoryAlertStatus: trackStock
            ? getInventoryAlertStatus(stock.quantity, threshold.quantity)
            : "OK",
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: user.id,
          action: "inventory.supply.stock_preferences_changed",
          entityType: "InventorySupply",
          entityId: supply.id,
          newValue: { cafeteriaId, trackStock, lowStockAlertsEnabled },
        },
      });
    });
  } catch (error) {
    if (error instanceof InventoryAccessError) return { ok: false, error: error.message };
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return {
        ok: false,
        field: "name",
        error: "A supply with this name and unit already exists.",
      };
    }
    console.error("Failed to create supply:", error);
    return { ok: false, error: "Could not create the supply. Try again." };
  }

  revalidatePath("/admin/inventory");
  revalidatePath("/inventory");
  return { ok: true };
}

// Sets a menu product's stock quantity and low-stock threshold.
async function updateProductInventory(formData: FormData) {
  const user = await requireInventoryAccess();

  // Pulls the submitted product inventory fields from the update form.
  const productId = getString(formData, "productId");
  const stockQty = getQuantity(formData, "stockQty");
  const lowStockThreshold = getQuantity(formData, "lowStockThreshold");

  if (!productId) {
    throw new Error("Product is required.");
  }

  // Saves the product stock change and collects any low/out alert.
  // Product movement reasons are no longer passed because product changes do
  // not create InventoryMovement rows after productId was removed from that table.
  const alerts = await prisma.$transaction((tx) =>
    setProductInventoryLevel(tx, productId, stockQty, lowStockThreshold, user.id),
  );

  await sendInventoryAlerts(alerts);
  revalidatePath("/admin/inventory");
}

// Adds to or removes from a menu product's stock level.
async function adjustProductInventory(formData: FormData) {
  const user = await requireInventoryAccess();

  // Pulls the submitted product adjustment fields from the form.
  const productId = getString(formData, "productId");
  const direction = getString(formData, "direction");
  const quantity = getQuantity(formData, "quantity");

  if (!productId) {
    throw new Error("Product is required.");
  }

  if (quantity.lte(0)) {
    throw new Error("Adjustment quantity must be greater than zero.");
  }

  // Calculates and saves the product adjustment inside one database transaction.
  const alerts = await prisma.$transaction(async (tx) => {
    // Loads the product's current stock so the delta can be applied safely.
    const product = await tx.product.findUnique({
      where: { id: productId },
      select: {
        stockQty: true,
        lowStockThreshold: true,
      },
    });

    if (!product) {
      throw new Error("Product not found.");
    }

    // Converts the selected direction into a positive or negative stock change.
    const delta = direction === "remove" ? quantity.negated() : quantity;

    // Only the next product stock values are needed now; supply movement history
    // remains separate and continues to store TAKEN/RESTOCK reasons.
    return setProductInventoryLevel(
      tx,
      productId,
      product.stockQty.add(delta),
      product.lowStockThreshold,
      user.id,
      "Administrator product stock adjustment",
    );
  });

  await sendInventoryAlerts(alerts);
  revalidatePath("/admin/inventory");
}

async function saveSupplyInventory(
  formData: FormData,
  reason: "SET" | "RESTOCK",
): Promise<SupplyFormResult> {
  const user = await requireInventoryAccess();
  const supplyId = getString(formData, "supplyId");
  if (!supplyId) return { ok: false, error: "Supply is required." };

  let occurredAt;
  try {
    occurredAt =
      reason === "RESTOCK"
        ? inventoryMovementDate(formData.get("movementDate"), user.role)
        : new Date();
  } catch (error) {
    return { ok: false, field: "movementDate", error: (error as Error).message };
  }
  let result;
  try {
    result = await prisma.$transaction(
      async (tx) => {
        await configureInventoryCafeteria(tx, user.id, supplyId);
        await lockInventorySupplies(tx, [supplyId]);
        const supply = await tx.inventorySupply.findUnique({ where: { id: supplyId } });
        if (!supply?.isActive)
          return { ok: false, error: "This supply is no longer available." } as const;
        if (!supply.trackStock)
          return { ok: false, error: "Stock is not tracked for this supply." } as const;
        if (!supply.canonicalUnit)
          return { ok: false, error: "Configure the stock unit before changing stock." } as const;

        const stockUnit = supplyStockUnit(supply);
        const unitToken = formData.get("stockUnit");
        if (unitToken !== null && unitToken !== stockUnit.token) {
          return { ok: false, error: "The stock unit changed. Refresh and try again." } as const;
        }
        // Earlier forms submitted canonical quantities.
        const factor = unitToken === null ? new Prisma.Decimal(1) : stockUnit.factor;
        const stock = readSupplyQuantity(
          formData,
          reason === "SET" ? "stockQty" : "quantity",
          factor,
        );
        if (!stock.ok) return stock;
        const threshold =
          reason === "SET"
            ? readSupplyQuantity(formData, "lowStockThreshold", factor)
            : ({ ok: true, quantity: supply.lowStockThreshold } as const);
        if (!threshold.ok) return threshold;

        const nextStock = reason === "SET" ? stock.quantity : supply.stockQty.add(stock.quantity);
        const note =
          reason === "SET"
            ? "Inventory page update"
            : getString(formData, "note") || "Internal supply restock";
        return {
          ok: true,
          alerts: await setSupplyInventoryLevel(
            tx,
            supplyId,
            nextStock,
            threshold.quantity,
            reason,
            note,
            user.id,
            occurredAt,
          ),
        } as const;
      },
      { isolationLevel: "RepeatableRead" },
    );
  } catch (error) {
    if (error instanceof InventoryAccessError) return { ok: false, error: error.message };
    console.error("Failed to save supply inventory:", error);
    return { ok: false, error: "Could not save the stock change. Try again." };
  }
  if (!result.ok) return result;

  revalidatePath("/admin/inventory");
  revalidatePath("/inventory");
  try {
    const email = await sendInventoryAlerts(result.alerts);
    if (email.attempted === 0) return { ok: true };
    if (email.sent > 0) return { ok: true, email: "sent" };
    return { ok: true, email: email.skipped ? "skipped" : "failed" };
  } catch (error) {
    console.error("Failed to send inventory alert:", error);
    return { ok: true, email: "failed" };
  }
}

export async function updateSupplyInventory(formData: FormData) {
  return saveSupplyInventory(formData, "SET");
}

export async function adjustSupplyInventory(formData: FormData) {
  return saveSupplyInventory(formData, "RESTOCK");
}

export async function saveWithdrawalPresets(formData: FormData): Promise<SupplyFormResult> {
  const user = await requirePermission(PERMISSIONS.ADMIN_ACCESS);
  if (!hasPermission(user, PERMISSIONS.INVENTORY_MANAGE))
    return { ok: false, error: "You do not have permission to edit inventory." };

  const supplyId = getString(formData, "supplyId");
  const version = getString(formData, "version");
  const stale = { ok: false, error: "This supply changed. Refresh before saving again." } as const;
  let result: SupplyFormResult;
  try {
    result = await prisma.$transaction(
      async (tx): Promise<SupplyFormResult> => {
        await configureInventoryCafeteria(tx, user.id, supplyId);
        const supply = await tx.inventorySupply.findUnique({ where: { id: supplyId } });
        if (!supply?.isActive) return { ok: false, error: "This supply is no longer available." };
        if (!supply.canonicalUnit)
          return { ok: false, error: "Configure the stock unit before saving quick amounts." };
        if (version !== supply.updatedAt.toISOString()) return stale;

        const stockUnit = supplyStockUnit(supply);
        const quantities: Prisma.Decimal[] = [];
        for (const field of withdrawalPresetFields) {
          const input = getString(formData, field).replace(",", ".");
          if (!input) continue;
          if (!/^(?:\d+\.?\d*|\.\d+)$/.test(input))
            return { ok: false, field, error: "Enter a valid quantity." };
          try {
            const quantity = supplyWithdrawalQuantity(input, stockUnit, supply.canonicalUnit);
            if (quantities.some((saved) => saved.eq(quantity)))
              return { ok: false, field, error: "Enter a different amount for each shortcut." };
            quantities.push(quantity);
          } catch (error) {
            return {
              ok: false,
              field,
              error: error instanceof Error ? error.message : "Enter a valid quantity.",
            };
          }
        }

        const previous = supply.withdrawalPresetQuantities.map((quantity) => quantity.toFixed());
        const next = quantities.map((quantity) => quantity.toFixed());
        if (
          previous.length === next.length &&
          previous.every((value, index) => value === next[index])
        )
          return { ok: true };

        await tx.inventorySupply.update({
          where: { id: supplyId },
          data: { withdrawalPresetQuantities: quantities },
        });
        await tx.auditLog.create({
          data: {
            actorUserId: user.id,
            action: "inventory.supply.withdrawal-presets.edited",
            entityType: "InventorySupply",
            entityId: supplyId,
            previousValue: { canonicalUnit: supply.canonicalUnit, quantities: previous },
            newValue: { canonicalUnit: supply.canonicalUnit, quantities: next },
          },
        });
        return { ok: true };
      },
      { isolationLevel: "Serializable" },
    );
  } catch (error) {
    if (error instanceof InventoryAccessError) return { ok: false, error: error.message };
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034")
      return stale;
    console.error("Failed to save withdrawal presets:", error);
    return { ok: false, error: "Could not save quick amounts. Refresh and try again." };
  }
  if (result.ok) {
    revalidatePath(`/admin/inventory/${supplyId}`);
    revalidatePath("/inventory");
  }
  return result;
}

// Metadata and stock are saved together so a unit edit cannot partially apply.
export async function editSupply(formData: FormData): Promise<SupplyFormResult> {
  const user = await requireInventoryAccess();
  const supplyId = getString(formData, "supplyId");
  const name = getString(formData, "name");
  const unit = getString(formData, "unit");
  if (!name) return { ok: false, field: "name", error: "Enter a supply name." };
  const mapping = classifySupplyUnit(unit, formData.get("countAsEntered") === "yes");
  if (!unit || !mapping.canonicalUnit)
    return {
      ok: false,
      field: "unit",
      error: "Choose a known unit or confirm that each custom unit counts as one.",
    };
  let result;
  try {
    result = await prisma.$transaction(
      async (tx) => {
        await configureInventoryCafeteria(tx, user.id, supplyId);
        await lockInventorySupplies(tx, [supplyId]);
        const current = await tx.inventorySupply.findUnique({ where: { id: supplyId } });
        if (!current?.isActive)
          return { ok: false, error: "This supply is no longer available." } as const;
        if (getString(formData, "version") !== current.updatedAt.toISOString())
          return { ok: false, error: "This supply changed. Refresh before saving again." } as const;
        let editMapping;
        try {
          editMapping = supplyEditMapping(current, unit, formData.get("countAsEntered") === "yes");
        } catch (error) {
          return {
            ok: false,
            field: "unit",
            error: error instanceof Error ? error.message : "Choose a valid stock unit.",
          } as const;
        }
        const stock = current.trackStock
          ? readSupplyQuantity(formData, "stockQty", mapping.factor)
          : ({ ok: true, quantity: current.stockQty } as const);
        if (!stock.ok) return stock;
        const threshold = current.trackStock
          ? readSupplyQuantity(formData, "lowStockThreshold", mapping.factor)
          : ({ ok: true, quantity: current.lowStockThreshold } as const);
        if (!threshold.ok) return threshold;
        // Normalize legacy balances once; historical movements keep their original units.
        const factor = editMapping.legacyFactor;
        await tx.inventorySupply.update({
          where: { id: supplyId },
          data: {
            name,
            unit,
            canonicalUnit: mapping.canonicalUnit,
            quantityCoverage: "COMPLETE",
            ...(current.trackStock &&
              !current.canonicalUnit && {
                stockQty: current.stockQty.mul(factor),
                lowStockThreshold: current.lowStockThreshold.mul(factor),
              }),
            ...(!current.canonicalUnit && current.standardUnitCost != null
              ? { standardUnitCost: current.standardUnitCost.div(factor) }
              : {}),
          },
        });
        const alerts = current.trackStock
          ? await setSupplyInventoryLevel(
              tx,
              supplyId,
              stock.quantity,
              threshold.quantity,
              "SET",
              "Supply details update",
              user.id,
            )
          : [];
        await tx.auditLog.create({
          data: {
            actorUserId: user.id,
            action: "inventory.supply.edited",
            entityType: "InventorySupply",
            entityId: supplyId,
            reason: "Supply details update",
            previousValue: {
              name: current.name,
              unit: current.unit,
              canonicalUnit: current.canonicalUnit,
              stockQty: current.stockQty.toString(),
              lowStockThreshold: current.lowStockThreshold.toString(),
            },
            newValue: {
              name,
              unit,
              canonicalUnit: mapping.canonicalUnit,
              legacyFactor: factor.toString(),
              stockQty: stock.quantity.toString(),
              lowStockThreshold: threshold.quantity.toString(),
            },
          },
        });
        return { ok: true, alerts } as const;
      },
      { isolationLevel: "Serializable" },
    );
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      return {
        ok: false,
        field: "name",
        error: "A supply with this name and unit already exists.",
      };
    if (error instanceof InventoryAccessError) return { ok: false, error: error.message };
    console.error("Failed to edit supply:", error);
    return { ok: false, error: "Could not save this supply. Refresh and try again." };
  }
  if (!result.ok) return result;
  revalidatePath("/admin/inventory");
  revalidatePath(`/admin/inventory/${supplyId}`);
  revalidatePath("/inventory");
  try {
    const email = await sendInventoryAlerts(result.alerts);
    if (email.attempted === 0) return { ok: true };
    if (email.sent > 0) return { ok: true, email: "sent" };
    return { ok: true, email: email.skipped ? "skipped" : "failed" };
  } catch {
    return { ok: true, email: "failed" };
  }
}

export async function saveSupplyStockPreferences(formData: FormData): Promise<SupplyFormResult> {
  const user = await requireInventoryAccess();
  if (user.role !== "ADMIN" && user.role !== "MANAGER") {
    return { ok: false, error: "Only administrators and managers can change stock settings." };
  }
  const preferences = readStockPreferences(formData);
  if (!preferences.ok) return preferences;
  const { trackStock, lowStockAlertsEnabled } = preferences;
  const supplyId = getString(formData, "supplyId");
  const reason = "Stock tracking resumed — physical count";
  try {
    const result = await prisma.$transaction(async (tx): Promise<SupplyFormResult> => {
      const cafeteriaId = await configureInventoryCafeteria(tx, user.id, supplyId);
      await lockInventorySupplies(tx, [supplyId]);
      const supply = await tx.inventorySupply.findUniqueOrThrow({ where: { id: supplyId } });
      if (getString(formData, "version") !== supply.updatedAt.toISOString()) {
        return { ok: false, error: "This supply changed. Refresh before saving again." };
      }
      const modeChanged = supply.trackStock !== trackStock;
      if (!modeChanged && supply.lowStockAlertsEnabled === lowStockAlertsEnabled)
        return { ok: true };
      if (modeChanged && formData.get("confirmTracking") !== "yes") {
        return { ok: false, field: "trackStock", error: "Confirm the change to stock tracking." };
      }
      if (modeChanged && !supply.canonicalUnit) {
        return {
          ok: false,
          field: "trackStock",
          error: "Configure the supply unit before changing stock tracking.",
        };
      }
      let opening: Prisma.Decimal | undefined;
      let threshold: Prisma.Decimal | undefined;
      if (modeChanged && trackStock) {
        const unit = supplyStockUnit(supply);
        if (formData.get("stockUnit") !== unit.token) {
          return {
            ok: false,
            field: "stockQty",
            error: "The stock unit changed. Refresh and try again.",
          };
        }
        const stock = readSupplyQuantity(formData, "stockQty", unit.factor);
        if (!stock.ok) return stock;
        if (supply.canonicalUnit === "PIECE" && !stock.quantity.isInteger()) {
          return {
            ok: false,
            field: "stockQty",
            error: "Enter a whole quantity for this counted supply.",
          };
        }
        const low = readSupplyQuantity(formData, "lowStockThreshold", unit.factor);
        if (!low.ok) return low;
        opening = stock.quantity;
        threshold = low.quantity;
      }
      await tx.inventorySupply.update({
        where: { id: supplyId },
        data: {
          trackStock,
          lowStockAlertsEnabled,
          ...(!trackStock && { inventoryAlertStatus: "OK" }),
          ...(modeChanged && { trackingRevision: { increment: 1 } }),
        },
      });
      if (opening !== undefined && threshold !== undefined) {
        await setSupplyInventoryLevel(
          tx,
          supplyId,
          opening,
          threshold,
          "SET",
          reason,
          user.id,
          new Date(),
          undefined,
          true,
        );
      }
      await tx.auditLog.create({
        data: {
          actorUserId: user.id,
          action: "inventory.supply.stock_preferences_changed",
          entityType: "InventorySupply",
          entityId: supplyId,
          reason: opening === undefined ? "Stock settings updated" : reason,
          previousValue: {
            cafeteriaId,
            trackStock: supply.trackStock,
            lowStockAlertsEnabled: supply.lowStockAlertsEnabled,
            stockQty: supply.stockQty.toFixed(),
            lowStockThreshold: supply.lowStockThreshold.toFixed(),
          },
          newValue: {
            cafeteriaId,
            trackStock,
            lowStockAlertsEnabled,
            openingCount: opening?.toFixed() ?? null,
            lowStockThreshold: (threshold ?? supply.lowStockThreshold).toFixed(),
          },
        },
      });
      return { ok: true };
    });
    if (!result.ok) return result;
  } catch (error) {
    if (error instanceof InventoryAccessError) return { ok: false, error: error.message };
    console.error("Failed to update supply stock settings:", error);
    return { ok: false, error: "Could not save stock settings. Refresh and try again." };
  }
  revalidatePath("/admin");
  revalidatePath("/admin/inventory");
  revalidatePath(`/admin/inventory/${supplyId}`);
  revalidatePath("/inventory");
  return { ok: true };
}
