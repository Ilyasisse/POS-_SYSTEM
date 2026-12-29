"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/require-permission";
import { sendInventoryAlerts, setSupplyInventoryLevel } from "@/lib/inventory/inventory";
import { prisma } from "@/lib/prisma";
import {
  supplyDisplayQuantity,
  supplyWithdrawalQuantity,
  supplyStockUnit,
} from "@/lib/inventory/supply-units";
import { getPostHogClient } from "@/lib/posthog-server";

import { inventoryMovementDate, inventoryDateSelection } from "@/lib/inventory/movement-date";
import {
  configureInventoryCafeteria,
  configureSupplyCreationCafeteria,
  InventoryAccessError,
} from "@/lib/inventory/cafeteria-context";

import { parseWithdrawalCursor, readWithdrawalHistory } from "@/lib/inventory/withdrawal-history";
import type { WithdrawalHistoryResult } from "./mobile-inventory-data";

export async function getInventoryWithdrawalPage(
  date: string,
  cursor: string,
): Promise<WithdrawalHistoryResult> {
  const user = await requirePermission(PERMISSIONS.INVENTORY_VIEW, {
    stations: ["CABITAAN"],
  });
  if (typeof date !== "string" || inventoryDateSelection(user.role, date).selectedDate !== date) {
    return { ok: false, error: "Choose an available inventory date.", retryable: false };
  }
  const parsed = parseWithdrawalCursor(cursor, date);
  if (!parsed) {
    return {
      ok: false,
      error: "Refresh the page to continue browsing withdrawals.",
      retryable: false,
    };
  }
  try {
    const page = await prisma.$transaction(
      async (tx) => {
        const cafeteriaId = await configureSupplyCreationCafeteria(tx, user.id);
        return readWithdrawalHistory(tx, cafeteriaId, date, parsed);
      },
      { isolationLevel: "RepeatableRead" },
    );
    return { ok: true, page };
  } catch (error) {
    if (error instanceof InventoryAccessError) {
      return { ok: false, error: error.message, retryable: false };
    }
    console.error("Failed to load withdrawal history:", error);
    return { ok: false, error: "Could not load more withdrawals.", retryable: true };
  }
}

export type TakeSupplyResult =
  | {
      ok: true;
      email: "sent" | "failed" | "skipped" | "none";
      confirmed: { name: string; quantity: string; unit: string };
    }
  | { ok: false; error: string; field?: "quantity" | "movementDate"; uncertain?: true };

function getString(formData: FormData, key: string) {
  return String(formData.get(key) || "").trim();
}

export async function takeSupplyInventory(formData: FormData): Promise<TakeSupplyResult> {
  const user = await requirePermission(PERMISSIONS.INVENTORY_MANAGE, {
    stations: ["CABITAAN"],
  });
  const supplyId = getString(formData, "supplyId");
  const note = getString(formData, "note");
  const movementId = formData.has("movementId") ? getString(formData, "movementId") : undefined;
  if (
    movementId !== undefined &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(movementId)
  ) {
    return { ok: false, error: "Invalid withdrawal confirmation." };
  }

  if (!supplyId) {
    return { ok: false, error: "Select a supply first." };
  }

  let occurredAt;
  try {
    occurredAt = inventoryMovementDate(formData.get("movementDate"), user.role);
  } catch (error) {
    return { ok: false, field: "movementDate", error: (error as Error).message };
  }
  let result;
  try {
    result = await prisma.$transaction(
      async (tx) => {
        await configureInventoryCafeteria(tx, user.id, supplyId);
        const supply = await tx.inventorySupply.findUnique({
          where: { id: supplyId },
          select: {
            name: true,
            stockQty: true,
            lowStockThreshold: true,
            isActive: true,
            canonicalUnit: true,
            unit: true,
          },
        });

        if (!supply?.isActive) {
          return { ok: false, error: "This supply is no longer available." } as const;
        }
        if (!supply.canonicalUnit) {
          return { ok: false, error: "Ask an admin to configure the supply's unit." } as const;
        }
        if (
          movementId &&
          (await tx.inventoryMovement.findFirst({
            where: { id: movementId, supplyId },
            select: { id: true },
          }))
        ) {
          return {
            ok: false,
            error: "This withdrawal was already recorded. Check Recent withdrawals.",
          } as const;
        }
        const stockUnit = supplyStockUnit(supply);
        const unitToken = formData.get("stockUnit");
        if (unitToken !== null && unitToken !== stockUnit.token) {
          return {
            ok: false,
            error: "The stock unit changed. Refresh and select the supply again.",
          } as const;
        }

        // Submissions from earlier versions already contain canonical quantities.
        const inputUnit =
          unitToken === null
            ? supplyStockUnit({ unit: "", canonicalUnit: supply.canonicalUnit })
            : stockUnit;
        let quantity;
        try {
          quantity = supplyWithdrawalQuantity(
            getString(formData, "quantity"),
            inputUnit,
            supply.canonicalUnit,
          );
        } catch (error) {
          return {
            ok: false,
            field: "quantity",
            error: error instanceof Error ? error.message : "Enter a valid quantity.",
          } as const;
        }
        if (quantity.gt(supply.stockQty)) {
          return {
            ok: false,
            field: "quantity",
            error:
              "Only " +
              supplyDisplayQuantity(supply.stockQty, inputUnit.factor) +
              " " +
              inputUnit.label +
              " is currently in stock.",
          } as const;
        }

        return {
          ok: true as const,
          quantity,
          confirmed: {
            name: supply.name,
            quantity: supplyDisplayQuantity(quantity, stockUnit.factor),
            unit: stockUnit.label,
          },
          alerts: await setSupplyInventoryLevel(
            tx,
            supplyId,
            supply.stockQty.sub(quantity),
            supply.lowStockThreshold,
            "TAKEN",
            note || "Taken from inventory page",
            user.id,
            occurredAt,
            movementId,
          ),
        };
      },
      { isolationLevel: "RepeatableRead" },
    );
  } catch (error) {
    if (error instanceof InventoryAccessError) return { ok: false, error: error.message };
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002" && movementId)
        return {
          ok: false,
          error: "This confirmation was already used. Check Recent withdrawals.",
        };
      if (error.code === "P2034")
        return {
          ok: false,
          error: "Stock changed while saving. Check the current balance before confirming again.",
        };
    }
    console.error("Failed to record supply withdrawal:", error);
    return {
      ok: false,
      uncertain: true,
      error: "Could not confirm the withdrawal. Check Recent withdrawals before trying again.",
    };
  }

  if (!result.ok) return result;

  revalidatePath("/inventory");
  revalidatePath("/admin/inventory");

  const email = await sendInventoryAlerts(result.alerts).catch((error) => {
    console.error("Failed to send inventory alert:", error);
    return null;
  });

  try {
    const posthog = getPostHogClient();
    if (posthog) {
      posthog.capture({
        distinctId: user.id,
        event: "inventory_taken",
        properties: {
          supply_id: supplyId,
          quantity: result.quantity.toNumber(),
          staff_role: user.role,
        },
      });
      await posthog.flush();
    }
  } catch (error) {
    console.error("Failed to track supply withdrawal:", error);
  }

  if (!email) return { ok: true, email: "failed", confirmed: result.confirmed };
  if (email.attempted === 0) return { ok: true, email: "none", confirmed: result.confirmed };
  if (email.sent > 0) return { ok: true, email: "sent", confirmed: result.confirmed };
  return { ok: true, email: email.skipped ? "skipped" : "failed", confirmed: result.confirmed };
}
