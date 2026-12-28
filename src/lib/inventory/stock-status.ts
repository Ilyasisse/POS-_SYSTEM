import { Prisma, type InventoryAlertStatus } from "@prisma/client";

/**
 * Calculates the inventory alert status for a stock quantity and low-stock threshold.
 *
 * @param stockQty - The current stock quantity.
 * @param lowStockThreshold - The threshold that marks an item as low stock.
 * @returns The current inventory alert status.
 */
export function getInventoryAlertStatus(
  stockQty: number | Prisma.Decimal,
  lowStockThreshold: number | Prisma.Decimal,
): InventoryAlertStatus {
  const stock = new Prisma.Decimal(stockQty);
  const threshold = new Prisma.Decimal(lowStockThreshold);
  if (stock.lte(0)) {
    return "OUT";
  }

  if (threshold.gt(0) && stock.lte(threshold)) {
    return "LOW";
  }

  return "OK";
}
