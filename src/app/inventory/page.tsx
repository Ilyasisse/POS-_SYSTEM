import type { Prisma } from "@prisma/client";
import Link from "next/link";
import InventoryDateSelector from "@/components/inventory/InventoryDateSelector";
import { inventoryDateRange, inventoryDateSelection } from "@/lib/inventory/movement-date";
import { getTodaySupplyDateKey } from "@/lib/supplies/supply-purchases";
import { bodyFont, displayFont } from "@/components/customer/customer-order-styles";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/require-permission";
import { getInventoryAlertStatus } from "@/lib/inventory/inventory";
import {
  supplyDisplayQuantity,
  supplyQuantityLabel,
  supplyMovementDisplay,
  supplyStockUnit,
} from "@/lib/inventory/supply-units";
import { prisma } from "@/lib/prisma";
import { takeSupplyInventory } from "./actions";
import InventorySupplyPicker from "./InventorySupplyPicker";
import MobileInventory from "./MobileInventory";
import { configureSupplyCreationCafeteria } from "@/lib/inventory/cafeteria-context";

type StatusSummary = {
  ok: number;
  low: number;
  out: number;
};

function addStatus(summary: StatusSummary, status: "OK" | "LOW" | "OUT") {
  if (status === "OUT") {
    summary.out += 1;
  } else if (status === "LOW") {
    summary.low += 1;
  } else {
    summary.ok += 1;
  }
}

export default async function InventoryPage({
  searchParams,
}: {
  searchParams?: Promise<{ date?: string | string[] }>;
}) {
  const user = await requirePermission(PERMISSIONS.INVENTORY_VIEW, { stations: ["CABITAAN"] });
  const { today, selectedDate, canSelectDate } = inventoryDateSelection(
    user.role,
    (await searchParams)?.date,
  );
  const dateRange = inventoryDateRange(selectedDate);
  const canTake = hasPermission(user, PERMISSIONS.INVENTORY_MANAGE);
  const [supplies, takenMovements, takenCount] = await prisma.$transaction(
    async (tx) => {
      const cafeteriaId = await configureSupplyCreationCafeteria(tx, user.id);
      const movementWhere: Prisma.InventoryMovementWhereInput = {
        itemType: "Supply",
        delta: { lt: 0 },
        occurredAt: dateRange,
        reason: "TAKEN",
      };
      let supplyScope: Prisma.InventorySupplyWhereInput = {};
      if (cafeteriaId) {
        const owned = await tx.$queryRaw<{ id: string }[]>`
        SELECT supply.id FROM public."InventorySupply" supply
        WHERE to_jsonb(supply)->>'cafeteriaId' = ${cafeteriaId}
      `;
        const ids = owned.map(({ id }) => id);
        supplyScope = { id: { in: ids } };

        const unlinked = await tx.$queryRaw<{ id: string }[]>`
        SELECT movement.id FROM public."InventoryMovement" movement
        WHERE movement."supplyId" IS NULL
          AND movement."occurredAt" >= ${dateRange.gte}
          AND movement."occurredAt" < ${dateRange.lt}
          AND to_jsonb(movement)->>'cafeteriaId' = ${cafeteriaId}
      `;
        movementWhere.OR = [
          { supplyId: { in: ids } },
          { id: { in: unlinked.map(({ id }) => id) } },
        ];
      }
      return Promise.all([
        tx.inventorySupply.findMany({
          where: { ...supplyScope, isActive: true },
          orderBy: [{ trackStock: "desc" }, { name: "asc" }],
          select: {
            id: true,
            name: true,
            unit: true,
            canonicalUnit: true,
            trackStock: true,
            stockQty: true,
            lowStockThreshold: true,
            withdrawalPresetQuantities: true,
            imageKey: true,
          },
        }),
        tx.inventoryMovement.findMany({
          where: movementWhere,
          include: { supply: { select: { unit: true, imageKey: true } } },
          take: 12,
          orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
        }),
        tx.inventoryMovement.count({ where: movementWhere }),
      ]);
    },
    { isolationLevel: "RepeatableRead" },
  );

  supplies.sort((left, right) =>
    left.trackStock === right.trackStock
      ? left.trackStock ? left.stockQty.comparedTo(right.stockQty) : 0
      : Number(right.trackStock) - Number(left.trackStock),
  );
  const catalog = supplies.map((supply) => {
    const stockUnit = supplyStockUnit(supply);
    const quantity = supply.trackStock
      ? supplyDisplayQuantity(supply.stockQty, stockUnit.factor)
      : null;
    return {
      id: supply.id,
      name: supply.name,
      unit: stockUnit.label,
      stockUnit: stockUnit.token,
      step: supply.canonicalUnit === "PIECE" ? "1" : stockUnit.step,
      stockQty: quantity,
      stockQtyLabel:
        quantity === null ? "Not tracked" : supplyQuantityLabel(quantity, stockUnit.label),
      status: supply.trackStock
        ? getInventoryAlertStatus(supply.stockQty, supply.lowStockThreshold)
        : ("NOT_TRACKED" as const),
      hasUnitMapping: supply.canonicalUnit !== null,
      canonicalUnit: supply.canonicalUnit,
      factor: stockUnit.factor.toFixed(),
      stockCanonical: supply.trackStock ? supply.stockQty.toFixed() : null,
      quickWithdrawalAmounts: supply.withdrawalPresetQuantities.map((preset) =>
        supplyDisplayQuantity(preset, stockUnit.factor),
      ),
      imageKey: supply.imageKey,
    };
  });
  const movements = takenMovements.map((movement) => {
    const display = supplyMovementDisplay(movement);
    const hasTime =
      getTodaySupplyDateKey(movement.createdAt) === getTodaySupplyDateKey(movement.occurredAt);
    return {
      id: movement.id,
      supplyId: movement.supplyId,
      imageKey: movement.supply?.imageKey ?? null,
      name: display.name,
      quantityLabel: [display.quantity.replace(/^-/, "−"), display.unit].filter(Boolean).join(" "),
      occurredAt: movement.occurredAt.toISOString(),
      timeLabel: movement.occurredAt.toLocaleString("en-GB", {
        month: "short",
        day: "numeric",
        ...(hasTime && { hour: "2-digit", minute: "2-digit" }),
        timeZone: "Africa/Nairobi",
      }),
      affectsStock: movement.affectsStock,
      note: movement.note === "Taken from inventory page" ? null : movement.note,
    };
  });
  const summary = supplies.reduce<StatusSummary>(
    (accumulator, supply) => {
      if (supply.trackStock)
        addStatus(accumulator, getInventoryAlertStatus(supply.stockQty, supply.lowStockThreshold));
      return accumulator;
    },
    { ok: 0, low: 0, out: 0 },
  );

  const desktop = (
    <section
      className="text-foreground hidden min-h-dvh bg-[linear-gradient(180deg,#f4eadb_0%,#fffaf3_34%,#e7d1b1_100%)] lg:block dark:bg-[linear-gradient(180deg,var(--background)_0%,var(--card)_45%,var(--background)_100%)]"
      style={{ fontFamily: bodyFont }}
    >
      <div className="mx-auto w-full max-w-7xl space-y-4 px-3 py-3 pb-28 sm:px-5 sm:py-5 sm:pb-28 lg:px-8 lg:py-6">
        <header className="border-border bg-card/88 flex flex-wrap items-center justify-between gap-3 rounded-3xl border p-4 shadow-[0_20px_60px_rgba(44,28,17,0.14)] sm:p-5">
          <div>
            <p className="text-muted-foreground text-xs tracking-[0.2em] uppercase">
              Inventory Use
            </p>
            <h1 className="mt-1 text-2xl sm:text-3xl" style={{ fontFamily: displayFont }}>
              Take Internal Supplies
            </h1>
            <p className="text-muted-foreground text-sm">
              Record supplies taken out during service. Manage restocking in admin.
            </p>
          </div>

          <Link
            prefetch={false}
            href="/kitchen/cabitaan"
            className="border-border text-foreground hover:bg-muted rounded-lg border px-3 py-2 text-sm font-semibold"
          >
            Back
          </Link>
        </header>

        <InventoryDateSelector
          key={`date-selector:${selectedDate}`}
          date={selectedDate}
          today={today}
          canSelectDate={canSelectDate}
        />

        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="border-border bg-card rounded-2xl border p-4 shadow-lg">
            <p className="text-muted-foreground text-sm font-semibold tracking-[0.14em] uppercase">
              OK
            </p>
            <p className="mt-2 text-3xl font-bold text-emerald-700 dark:text-emerald-300">
              {summary.ok}
            </p>
          </div>
          <div className="border-border bg-card rounded-2xl border p-4 shadow-lg">
            <p className="text-muted-foreground text-sm font-semibold tracking-[0.14em] uppercase">
              Low
            </p>
            <p className="mt-2 text-3xl font-bold text-amber-700 dark:text-amber-300">
              {summary.low}
            </p>
          </div>
          <div className="border-border bg-card rounded-2xl border p-4 shadow-lg">
            <p className="text-muted-foreground text-sm font-semibold tracking-[0.14em] uppercase">
              Out
            </p>
            <p className="mt-2 text-3xl font-bold text-red-700 dark:text-red-300">{summary.out}</p>
          </div>
          <div className="border-border bg-card rounded-2xl border p-4 shadow-lg">
            <p className="text-muted-foreground text-sm font-semibold tracking-[0.14em] uppercase">
              {selectedDate === today ? "Taken Today" : "Taken on selected date"}
            </p>
            <p className="text-foreground mt-2 text-3xl font-bold">{takenCount}</p>
          </div>
        </section>

        <InventorySupplyPicker
          key={`supply-picker:${selectedDate}`}
          movementDate={selectedDate}
          takeSupply={takeSupplyInventory}
          canTake={canTake}
          supplies={catalog}
        />

        <section className="border-border bg-card/88 rounded-3xl border p-4 shadow-[0_22px_65px_rgba(44,28,17,0.12)] sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-foreground text-lg font-bold">Recent Taken</h2>
            <span className="text-muted-foreground text-sm">{selectedDate}</span>
          </div>

          <div className="mt-3 space-y-2">
            {takenMovements.length === 0 ? (
              <div className="border-border text-muted-foreground rounded-xl border border-dashed p-5 text-center text-sm">
                No supplies taken on this date.
              </div>
            ) : (
              takenMovements.map((movement) => {
                const display = supplyMovementDisplay(movement);
                return (
                  <div
                    key={movement.id}
                    className="border-border bg-muted/50 min-w-0 rounded-xl border p-3"
                  >
                    <div className="flex min-w-0 items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="wrap-break-words text-foreground text-sm font-semibold">
                          {display.name}
                        </p>
                        <p className="text-muted-foreground mt-1 text-xs">
                          {movement.occurredAt.toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                            timeZone: "Africa/Nairobi",
                          })}
                        </p>
                      </div>
                      <span className="max-w-[45%] shrink-0 rounded-full bg-red-50 px-2.5 py-1 text-right text-xs font-bold text-red-700 dark:bg-red-950/40 dark:text-red-300">
                        {supplyQuantityLabel(display.quantity, display.unit)}
                      </span>
                    </div>
                    {!movement.affectsStock && (
                      <p className="text-muted-foreground text-xs">Usage only</p>
                    )}
                    {movement.note ? (
                      <p className="wrap-break-words text-muted-foreground mt-2 text-xs">
                        {movement.note}
                      </p>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </section>
  );

  return (
    <>
      <MobileInventory
        supplies={catalog}
        movements={movements}
        canTake={canTake}
        canSelectDate={canSelectDate}
        date={selectedDate}
        today={today}
        takeSupply={takeSupplyInventory}
      />
      {desktop}
    </>
  );
}
