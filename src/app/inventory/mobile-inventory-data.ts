import { Prisma, type CanonicalUnit } from "@prisma/client";
import type { CatalogSupply } from "@/components/inventory/SupplyCatalog";
import { supplyDisplayQuantity, supplyWithdrawalQuantity } from "@/lib/inventory/supply-units";

export type MobileSupply = CatalogSupply & {
  stockUnit: string;
  step: string;
  canonicalUnit: CanonicalUnit | null;
  factor: string;
  stockCanonical: string;
  quickWithdrawalAmounts: string[];
  imageKey: string | null;
};

export type MobileMovement = {
  id: string;
  supplyId: string | null;
  imageKey: string | null;
  name: string;
  quantityLabel: string;
  desktopQuantityLabel: string;
  occurredAt: string;
  timeLabel: string;
  note: string | null;
};

export type WithdrawalHistoryPage = {
  movements: MobileMovement[];
  totalCount: number;
  nextCursor: string | null;
  hasMore: boolean;
};

export type WithdrawalHistoryResult =
  { ok: true; page: WithdrawalHistoryPage } | { ok: false; error: string; retryable: boolean };

export function isWithdrawable(supply: MobileSupply, canTake: boolean) {
  return (
    canTake &&
    supply.hasUnitMapping &&
    supply.status !== "OUT" &&
    (supply.canonicalUnit !== "PIECE" || new Prisma.Decimal(supply.stockCanonical).gte(1))
  );
}

export function withdrawalPreview(supply: MobileSupply, input: string) {
  const stock = new Prisma.Decimal(supply.stockCanonical);
  const factor = new Prisma.Decimal(supply.factor);
  if (!supply.canonicalUnit) return { error: "Ask an admin to configure the stock unit." };
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(input)) return { error: "Enter a valid quantity." };
  try {
    const quantity = supplyWithdrawalQuantity(input, { factor }, supply.canonicalUnit);
    if (quantity.gt(stock)) return { error: "Enter a quantity within the available stock." };
    return { remaining: supplyDisplayQuantity(stock.sub(quantity), factor) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Enter a valid quantity." };
  }
}

export function withdrawalPresets(supply: MobileSupply) {
  if (supply.quickWithdrawalAmounts.length) return supply.quickWithdrawalAmounts;
  if (supply.canonicalUnit === "PIECE") return ["1", "2", "5"];
  return supply.factor === "1000" ? ["0.5", "1", "2"] : ["100", "250", "500"];
}

export function steppedWithdrawal(supply: MobileSupply, input: string, direction: 1 | -1) {
  const stock = new Prisma.Decimal(supply.stockQty);
  const max = supply.canonicalUnit === "PIECE" ? stock.floor() : stock;
  const min = new Prisma.Decimal(supply.step);
  const increment = new Prisma.Decimal(supply.factor === "1000" ? "0.5" : "1");
  let current = new Prisma.Decimal(0);
  try {
    const value = new Prisma.Decimal(input);
    if (value.isFinite() && value.gt(0)) current = value;
  } catch {
    // A blank or incomplete input starts the stepper at zero.
  }
  const next = Prisma.Decimal.min(
    max,
    Prisma.Decimal.max(min, current.add(increment.mul(direction))),
  );
  return supply.canonicalUnit === "PIECE" ? next.floor().toFixed() : next.toFixed();
}
