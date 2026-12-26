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
  const supply = await prisma
    .$transaction(async (tx) => {
      await configureInventoryCafeteria(tx, user.id, supplyId);
      return tx.inventorySupply.findUnique({ where: { id: supplyId } });
    })
    .catch((error) => {
      if (error instanceof InventoryAccessError) notFound();
      throw error;
    });
  if (!supply?.isActive) notFound();
  const stockUnit = supplyStockUnit(supply);
  const version = supply.updatedAt.toISOString();
  return (
    <AdminPage title={supply.name} description="Edit this inventory supply and its stock settings.">
      <Link href="/admin/inventory" className="text-sm underline">
        Back to inventory
      </Link>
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
          stockQty: supplyDisplayQuantity(supply.stockQty, stockUnit.factor),
          lowStockThreshold: supplyDisplayQuantity(supply.lowStockThreshold, stockUnit.factor),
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
    </AdminPage>
  );
}
