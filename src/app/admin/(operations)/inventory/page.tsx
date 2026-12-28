import Link from "next/link";
import { inventoryCafeteriaScope } from "@/lib/inventory/cafeteria-context";
import { hasPermission } from "@/lib/auth/permissions";
import { AdminPage } from "@/components/admin/shared";
import { ToastOnMount, type ToastTone } from "@/components/ui/toast";
import { prisma } from "@/lib/prisma";
import { normalizeFilterChoice } from "@/lib/admin/admin-filters";
import { getInventoryAlertStatus } from "@/lib/inventory/inventory";
import {
  supplyDisplayQuantity,
  supplyQuantityLabel,
  supplyMovementDisplay,
  supplyStockUnit,
} from "@/lib/inventory/supply-units";
import {
  AdminInventoryPageProps,
  InventoryStatus,
  StatusSummary,
} from "@/types/admin/Inventory.types";
import { adjustSupplyInventory, updateSupplyInventory } from "./actions";
import CreateSupplyForm from "./_compoents/CreateSupplyForm";
import InventorySummary from "./_compoents/InventorySummary";
import InventorySupplyWorkspace from "./_compoents/InventorySupplyWorkspace";
import RecentInventoryActivity from "./_compoents/RecentInventoryActitvity";
import InventoryDateSelector from "@/components/inventory/InventoryDateSelector";
import { inventoryDateRange, inventoryDateSelection } from "@/lib/inventory/movement-date";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/require-permission";

function addStatus(summary: StatusSummary, status: InventoryStatus) {
  if (status === "OUT") {
    summary.out += 1;
  } else if (status === "LOW") {
    summary.low += 1;
  } else {
    summary.ok += 1;
  }
}

function getInventoryEmailMessage(value?: string): { tone: ToastTone; message: string } | null {
  if (value === "sent") return { tone: "success", message: "Inventory email sent." };
  if (value === "failed") return { tone: "error", message: "Inventory email failed." };
  if (value === "skipped") return { tone: "warning", message: "Inventory email skipped." };
  if (value === "none") return { tone: "info", message: "No inventory email needed." };
  return null;
}

function InventoryNotice({ notice }: { notice: { tone: ToastTone; message: string } | null }) {
  if (!notice) {
    return null;
  }

  return <ToastOnMount tone={notice.tone} description={notice.message} />;
}

export default async function AdminInventoryPage({ searchParams }: AdminInventoryPageProps) {
  const params = await searchParams;
  const statusFilter = normalizeFilterChoice(
    params?.status,
    ["all", "ok", "low", "out"] as const,
    "all",
  );
  const user = await requirePermission(PERMISSIONS.ADMIN_ACCESS);
  const canConfigure =
    (user.role === "ADMIN" || user.role === "MANAGER") &&
    hasPermission(user, PERMISSIONS.INVENTORY_MANAGE);
  const inactive = canConfigure && params?.inactive === "1";
  const { today, selectedDate, canSelectDate } = inventoryDateSelection(user.role, params?.date);
  const dateRange = inventoryDateRange(selectedDate);
  const notice = getInventoryEmailMessage(params?.inventoryEmail);

  const [supplies, movements, takenTodayMovements] = await prisma.$transaction(async (tx) => {
    const { supplies: scope } = await inventoryCafeteriaScope(tx, user.id);
    return Promise.all([
      tx.inventorySupply.findMany({
        where: {
          ...scope,
          isActive: !inactive,
        },
        orderBy: {
          name: "asc",
        },
      }),
      tx.inventoryMovement.findMany({
        where: {
          occurredAt: dateRange,
          itemType: "Supply",
          supply: { is: scope },
        },
        include: { supply: { select: { unit: true } } },
        take: 8,
        orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
      }),
      tx.inventoryMovement.findMany({
        where: {
          itemType: "Supply",
          supply: { is: scope },
          delta: {
            lt: 0,
          },
          occurredAt: inventoryDateRange(today),
          reason: "TAKEN",
        },
        select: {
          id: true,
          itemName: true,
          delta: true,
        },
      }),
    ]);
  });

  const enrichedSupplies = supplies.map((supply) => {
    const stockUnit = supplyStockUnit(supply);
    const stockQty = supply.trackStock
      ? supplyDisplayQuantity(supply.stockQty, stockUnit.factor)
      : null;
    return {
      id: supply.id,
      name: supply.name,
      unit: stockUnit.label,
      stockUnit: stockUnit.token,
      step: stockUnit.step,
      hasUnitMapping: supply.canonicalUnit !== null,
      stockQty,
      stockQtyLabel:
        stockQty === null ? "Not tracked" : supplyQuantityLabel(stockQty, stockUnit.label),
      lowStockThreshold: supply.trackStock
        ? supplyDisplayQuantity(supply.lowStockThreshold, stockUnit.factor)
        : null,
      status: supply.trackStock
        ? getInventoryAlertStatus(supply.stockQty, supply.lowStockThreshold)
        : ("NOT_TRACKED" as const),
    };
  });
  const summary = enrichedSupplies.reduce<StatusSummary>(
    (accumulator, supply) => {
      if (supply.status !== "NOT_TRACKED") addStatus(accumulator, supply.status);
      return accumulator;
    },
    { ok: 0, low: 0, out: 0 },
  );

  return (
    <AdminPage title="Inventory" description="Track stock levels and manage inventory">
      <InventoryNotice notice={notice} />
      {canConfigure && (
        <Link
          className="text-sm underline"
          href={inactive ? "/admin/inventory" : "/admin/inventory?inactive=1"}
        >
          {inactive ? "View active supplies" : "View inactive supplies"}
        </Link>
      )}
      {inactive ? (
        <div className="grid gap-2">
          {supplies.length ? (
            supplies.map((supply) => (
              <Link
                key={supply.id}
                className="text-sm underline"
                href={`/admin/inventory/${supply.id}`}
              >
                {supply.name}
              </Link>
            ))
          ) : (
            <p>No inactive supplies.</p>
          )}
        </div>
      ) : (
        <>
          <InventorySummary summary={summary} takenTodayCount={takenTodayMovements.length} />
          <InventoryDateSelector
            key={selectedDate}
            date={selectedDate}
            today={today}
            canSelectDate={canSelectDate}
            filters={{ q: params?.q ?? "", status: statusFilter }}
          />
          {canConfigure && <CreateSupplyForm />}
          <InventorySupplyWorkspace
            key={JSON.stringify([params?.q ?? "", statusFilter, selectedDate])}
            supplies={enrichedSupplies}
            movementDate={selectedDate}
            updateStock={updateSupplyInventory}
            restock={adjustSupplyInventory}
            initialSearch={params?.q ?? ""}
            initialFilter={
              { all: "ALL", ok: "OK", low: "LOW", out: "OUT" }[statusFilter] as
                "ALL" | InventoryStatus
            }
          />
        </>
      )}
      <RecentInventoryActivity
        movements={movements.map((movement) => {
          const display = supplyMovementDisplay(movement);
          return {
            ...movement,
            itemName: display.name,
            delta: display.quantity,
            deltaLabel: supplyQuantityLabel(display.quantity, display.unit),
            unit: display.unit,
          };
        })}
      />
    </AdminPage>
  );
}
