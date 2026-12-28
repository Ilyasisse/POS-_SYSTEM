export type StatusSummary = {
  ok: number;
  low: number;
  out: number;
};

export type InventoryStatus = "OK" | "LOW" | "OUT" | "NOT_TRACKED";

export type InventorySupplyRow = {
  id: string;
  name: string;
  stockQty: string | null;
  stockQtyLabel: string;
  unit: string;
  stockUnit: string;
  step: string;
  hasUnitMapping: boolean;
  lowStockThreshold: string | null;
  status: InventoryStatus;
};

export type InventoryMovementRow = {
  id: string;
  itemName: string;
  reason: string;
  affectsStock: boolean;
  delta: string;
  deltaLabel: string;
  unit: string;
  createdAt: Date;
  occurredAt: Date;
};

export type AdminInventoryPageProps = {
  searchParams?: Promise<{
    date?: string;
    inactive?: string;
    inventoryEmail?: string;
    q?: string;
    status?: string;
  }>;
};
