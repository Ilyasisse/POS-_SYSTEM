"use server";

import { revalidatePath } from "next/cache";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/require-permission";
import { sendInventoryAlerts, setSupplyInventoryLevel } from "@/lib/inventory/inventory";
import { prisma } from "@/lib/prisma";
import {
  supplyDisplayQuantity,
  supplyInputQuantity,
  supplyStockUnit,
} from "@/lib/inventory/supply-units";
import { getPostHogClient } from "@/lib/posthog-server";
import { inventoryMovementDate } from "@/lib/inventory/movement-date";
import {
  configureInventoryCafeteria,
  InventoryAccessError,
} from "@/lib/inventory/cafeteria-context";

type TakeSupplyFailure = {
  ok: false;
  error: string;
  field?: "quantity" | "movementDate";
  supplyId?: string;
};

type TakeSupplyResult =
  | { ok: true; email: "sent" | "failed" | "skipped" | "none"; refreshFailed?: boolean }
  | TakeSupplyFailure;

type WithdrawalItem = { supplyId: string; stockUnit: string | null; quantity: string };

class WithdrawalError extends Error {
  constructor(readonly result: TakeSupplyFailure) {
    super(result.error);
  }
}

function getString(formData: FormData, key: string) {
  return String(formData.get(key) || "").trim();
}

function withdrawalItems(formData: FormData, multiple: boolean): WithdrawalItem[] {
  if (!multiple) {
    const supplyId = getString(formData, "supplyId");
    if (!supplyId) throw new WithdrawalError({ ok: false, error: "Select a supply first." });
    const token = formData.get("stockUnit");
    return [
      {
        supplyId,
        stockUnit: token === null ? null : String(token),
        quantity: getString(formData, "quantity"),
      },
    ];
  }
  let input: unknown;
  try {
    input = JSON.parse(getString(formData, "items"));
  } catch {
    throw new WithdrawalError({ ok: false, error: "Select supplies and enter their quantities." });
  }
  if (!Array.isArray(input) || input.length === 0) {
    throw new WithdrawalError({ ok: false, error: "Select at least one supply." });
  }
  const ids = new Set<string>();
  return input.map((item: unknown) => {
    if (
      !item ||
      typeof item !== "object" ||
      !("supplyId" in item) ||
      typeof item.supplyId !== "string" ||
      !item.supplyId.trim() ||
      !("stockUnit" in item) ||
      typeof item.stockUnit !== "string" ||
      !item.stockUnit ||
      !("quantity" in item) ||
      typeof item.quantity !== "string"
    ) {
      throw new WithdrawalError({
        ok: false,
        error: "Select supplies and enter their quantities.",
      });
    }
    const supplyId = item.supplyId.trim();
    if (ids.has(supplyId)) {
      throw new WithdrawalError({
        ok: false,
        supplyId,
        error: "Each supply can only be selected once.",
      });
    }
    ids.add(supplyId);
    return { supplyId, stockUnit: item.stockUnit, quantity: item.quantity.trim() };
  });
}

export async function takeSupplyInventory(formData: FormData): Promise<TakeSupplyResult> {
  return recordWithdrawals(formData, false);
}

export async function takeSuppliesInventory(formData: FormData): Promise<TakeSupplyResult> {
  return recordWithdrawals(formData, true);
}

async function recordWithdrawals(formData: FormData, multiple: boolean): Promise<TakeSupplyResult> {
  const user = await requirePermission(PERMISSIONS.INVENTORY_MANAGE, { stations: ["CABITAAN"] });
  const note = getString(formData, "note");
  let items;
  let occurredAt;
  try {
    items = withdrawalItems(formData, multiple);
  } catch (error) {
    if (error instanceof WithdrawalError) return error.result;
    throw error;
  }
  try {
    occurredAt = inventoryMovementDate(formData.get("movementDate"));
  } catch (error) {
    return { ok: false, field: "movementDate", error: (error as Error).message };
  }
  let result;
  let activeSupplyId: string | undefined;
  try {
    result = await prisma.$transaction(
      async (tx) => {
        const validated = [];
        // Consistent write ordering avoids deadlocks between overlapping selections.
        const ordered = [...items].sort((a, b) =>
          a.supplyId < b.supplyId ? -1 : a.supplyId > b.supplyId ? 1 : 0,
        );
        for (const item of ordered) {
          const { supplyId } = item;
          activeSupplyId = supplyId;
          await configureInventoryCafeteria(tx, user.id, supplyId);
          const supply = await tx.inventorySupply.findUnique({
            where: { id: supplyId },
            select: {
              stockQty: true,
              lowStockThreshold: true,
              isActive: true,
              canonicalUnit: true,
              unit: true,
            },
          });
          if (!supply?.isActive) {
            throw new WithdrawalError({
              ok: false,
              supplyId,
              error: "This supply is no longer available.",
            });
          }
          if (!supply.canonicalUnit) {
            throw new WithdrawalError({
              ok: false,
              supplyId,
              error: "Ask an admin to configure the supply's unit.",
            });
          }
          const stockUnit = supplyStockUnit(supply);
          if (item.stockUnit !== null && item.stockUnit !== stockUnit.token) {
            throw new WithdrawalError({
              ok: false,
              supplyId,
              error: "The stock unit changed. Refresh and select the supply again.",
            });
          }
          // Only the original action accepts legacy canonical quantities.
          const inputUnit =
            item.stockUnit === null
              ? supplyStockUnit({ unit: "", canonicalUnit: supply.canonicalUnit })
              : stockUnit;
          let quantity;
          try {
            quantity = supplyInputQuantity(item.quantity, inputUnit.factor, { positive: true });
          } catch (error) {
            throw new WithdrawalError({
              ok: false,
              supplyId,
              field: "quantity",
              error: error instanceof Error ? error.message : "Enter a valid quantity.",
            });
          }
          if (quantity.gt(supply.stockQty)) {
            throw new WithdrawalError({
              ok: false,
              supplyId,
              field: "quantity",
              error:
                "Only " +
                supplyDisplayQuantity(supply.stockQty, inputUnit.factor) +
                " " +
                inputUnit.label +
                " is currently in stock.",
            });
          }
          validated.push({ supplyId, supply, quantity });
        }
        // No stock writes happen until every item passes validation. Later failures
        // must throw to roll back all deductions and both histories together.
        const alerts: Awaited<ReturnType<typeof setSupplyInventoryLevel>> = [];
        for (const { supplyId, supply, quantity } of validated) {
          activeSupplyId = supplyId;
          alerts.push(
            ...(await setSupplyInventoryLevel(
              tx,
              supplyId,
              supply.stockQty.sub(quantity),
              supply.lowStockThreshold,
              "TAKEN",
              note || "Taken from inventory page",
              user.id,
              occurredAt,
            )),
          );
        }
        return { withdrawals: validated, alerts };
      },
      { isolationLevel: "RepeatableRead", timeout: 15_000 },
    );
  } catch (error) {
    if (error instanceof WithdrawalError) return error.result;
    if (error instanceof InventoryAccessError)
      return { ok: false, supplyId: activeSupplyId, error: error.message };
    console.error("Failed to record supply withdrawal:", error);
    return {
      ok: false,
      supplyId: activeSupplyId,
      error: "Could not record the withdrawal. Check Recent Taken before trying again.",
    };
  }
  // Stock has committed; notification failures must not invite another deduction.
  let refreshFailed = false;
  for (const path of ["/inventory", "/admin/inventory"]) {
    try {
      revalidatePath(path);
    } catch (error) {
      refreshFailed = true;
      console.error("Failed to refresh inventory:", error);
    }
  }
  const email = await sendInventoryAlerts(result.alerts).catch((error) => {
    console.error("Failed to send inventory alert:", error);
    return null;
  });
  try {
    const posthog = getPostHogClient();
    if (posthog) {
      for (const { supplyId, quantity } of result.withdrawals) {
        posthog.capture({
          distinctId: user.id,
          event: "inventory_taken",
          properties: {
            supply_id: supplyId,
            quantity: quantity.toNumber(),
            staff_role: user.role,
          },
        });
      }
      await posthog.flush();
    }
  } catch (error) {
    console.error("Failed to track supply withdrawal:", error);
  }
  const success = { ok: true as const, refreshFailed };
  if (!email) return { ...success, email: "failed" };
  if (email.attempted === 0) return { ...success, email: "none" };
  if (email.sent > 0) return { ...success, email: "sent" };
  return { ...success, email: email.skipped ? "skipped" : "failed" };
}
