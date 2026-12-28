import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/shared";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/require-permission";
import { supplyDisplayQuantity, supplyStockUnit } from "@/lib/inventory/supply-units";
import {
  configureInventoryCafeteria,
  InventoryAccessError,
} from "@/lib/inventory/cafeteria-context";
import SupplyStockPreferencesForm from "./SupplyStockPreferencesForm";
import { getInventoryAlertStatus } from "@/lib/inventory/inventory";
import { supplyMovementDisplay, supplyQuantityLabel } from "@/lib/inventory/supply-units";
import RecentInventoryActivity from "../_compoents/RecentInventoryActitvity";
import SupplyPhotoForm from "./SupplyPhotoForm";
import SupplyWithdrawalPresetsForm from "./SupplyWithdrawalPresetsForm";
import SupplyDetailsForm from "./SupplyDetailsForm";

export default async function SupplyDetailsPage({
  params,
}: {
  params: Promise<{ supplyId: string }>;
}) {
  const user = await requirePermission(PERMISSIONS.INVENTORY_MANAGE);
  const { supplyId } = await params;
  const canConfigure = user.role === "ADMIN" || user.role === "MANAGER";
  const result = await prisma
    .$transaction(async (tx) => {
      await configureInventoryCafeteria(tx, user.id, supplyId);
      return tx.inventorySupply.findUnique({
        where: { id: supplyId },
        include: {
          movements: { take: 12, orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }] },
        },
      });
    })
    .catch((error) => {
      if (error instanceof InventoryAccessError) notFound();
      throw error;
    });
  if (!result || (!result.isActive && !canConfigure)) notFound();
  const supply = result;
  const stockUnit = supplyStockUnit(supply);
  const version = supply.updatedAt.toISOString();
  return (
    <AdminPage title={supply.name} description="Edit this inventory supply and its stock settings.">
      <Link href="/admin/inventory" className="text-sm underline">
        Back to inventory
      </Link>
      {canConfigure && (
        <SupplyStockPreferencesForm
          key={`stock:${version}`}
          supply={{
            id: supply.id,
            version,
            trackStock: supply.trackStock,
            alertsEnabled: supply.lowStockAlertsEnabled,
            unit: stockUnit.label,
            token: stockUnit.token,
            whole: supply.canonicalUnit === "PIECE",
            status: supply.trackStock
              ? getInventoryAlertStatus(supply.stockQty, supply.lowStockThreshold)
              : "NOT_TRACKED",
            balance: supply.trackStock
              ? {
                  quantity: supplyDisplayQuantity(supply.stockQty, stockUnit.factor),
                  threshold: supplyDisplayQuantity(supply.lowStockThreshold, stockUnit.factor),
                }
              : null,
          }}
        />
      )}
      {supply.isActive && (
        <>
          <SupplyPhotoForm
            key={supply.imageKey ?? "none"}
            supplyId={supply.id}
            imageKey={supply.imageKey}
          />
          <SupplyDetailsForm
            key={version}
            supply={{
              id: supply.id,
              name: supply.name,
              unit: stockUnit.label,
              stockQty: supply.trackStock
                ? supplyDisplayQuantity(supply.stockQty, stockUnit.factor)
                : null,
              lowStockThreshold: supply.trackStock
                ? supplyDisplayQuantity(supply.lowStockThreshold, stockUnit.factor)
                : null,
              version,
            }}
          />
          <SupplyWithdrawalPresetsForm
            key={`withdrawal-presets:${version}`}
            supplyId={supply.id}
            version={version}
            unit={stockUnit.label}
            canonicalUnit={supply.canonicalUnit}
            amounts={supply.withdrawalPresetQuantities.map((quantity) =>
              supplyDisplayQuantity(quantity, stockUnit.factor),
            )}
          />
        </>
      )}
      <RecentInventoryActivity
        movements={supply.movements.map((movement) => {
          const display = supplyMovementDisplay({ ...movement, supply });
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
