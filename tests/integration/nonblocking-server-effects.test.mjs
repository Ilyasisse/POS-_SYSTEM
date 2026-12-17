import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function fixture(file, { failAnalytics = false, failWrite = false, analyticsEnabled = true } = {}) {
  const effects = [];
  const events = [];
  const errors = [];
  const logs = [];
  const writes = [];
  let flushed = 0;
  const quantity = { toNumber: () => 2, gt: () => false };
  class InventoryAccessError extends Error {}
  const user = { id: "staff-1", role: "ADMIN", fullName: "Staff" };
  const posthog = {
    capture(event) {
      events.push(event);
    },
    async flush() {
      flushed++;
      if (failAnalytics) throw new Error("Analytics unavailable");
    },
  };
  const dependencies = {
    "next/server": {
      after(callback) {
        effects.push(callback);
      },
    },
    "next/cache": { revalidatePath() {} },
    "next/navigation": {
      redirect(path) {
        throw new Error("redirect:" + path);
      },
    },
    "@prisma/client": { Prisma: { sql() {}, Decimal: class {} } },
    "@/lib/prisma": {
      prisma: {
        $transaction: async (callback) => {
          if (failWrite) throw new Error("Write failed");
          writes.push("transaction");
          return callback({
            $queryRaw: async () => [],
            order: {
              findMany: async () => [{ id: "order-1", total: 5, tableCheckId: "check-1" }],
              updateMany: async () => {},
            },
            payment: { createMany: async () => {} },
            inventorySupply: {
              findUnique: async () => ({
                isActive: true,
                canonicalUnit: "PIECE",
                unit: "piece",
                stockQty: { sub: () => quantity },
                lowStockThreshold: 1,
              }),
            },
          });
        },
        supplierCatalogItem: {
          findMany: async () => [
            {
              id: "catalog-1",
              unit: "piece",
              product: { name: "Tea", isActive: true },
            },
          ],
        },
      },
    },
    "@/lib/auth/permissions": { PERMISSIONS: {} },
    "@/lib/auth/require-permission": { requirePermission: async () => user },
    "@/lib/posthog-server": { getPostHogClient: () => (analyticsEnabled ? posthog : null) },
    "@/lib/suppliers/invoice-service": {
      createSupplierInvoiceDraft: async () => {
        if (failWrite) throw new Error("Write failed");
        writes.push("invoice");
        return { id: "invoice-1" };
      },
    },
    "@/lib/suppliers/invoice-recurrence-service": {},
    "@/lib/cashier/table-checks": { closeSettledTableChecks: async () => {} },
    "@/lib/cashier/table-transfer": {},
    "@/lib/inventory/inventory": {
      setSupplyInventoryLevel: async () => [],
      sendInventoryAlerts: async () => ({ attempted: 0 }),
    },
    "@/lib/inventory/supply-units": {
      supplyStockUnit: () => ({ token: "piece", factor: 1, label: "piece" }),
      supplyInputQuantity: () => quantity,
    },
    "@/lib/inventory/movement-date": { inventoryMovementDate: () => new Date() },
    "@/lib/inventory/cafeteria-context": {
      configureInventoryCafeteria: async () => {},
      InventoryAccessError,
    },
  };
  const source = readFileSync(file, "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  const privateExport = file.includes("/modifiers/") ? "\nexports.read = readModifierInput;" : "";
  vm.runInNewContext(js + privateExport, {
    exports,
    console: {
      error(...args) {
        errors.push(args);
      },
      log(...args) {
        logs.push(args);
      },
    },
    require(name) {
      assert.ok(name in dependencies, "Missing dependency " + name);
      return dependencies[name];
    },
  });
  const form = new FormData();
  for (const [key, value] of Object.entries({
    supplierId: "supplier-1",
    catalogItemId: "catalog-1",
    quantity: "2",
    unitPrice: "1",
    lineNotes: "",
    supplyId: "supply-1",
    tableId: "table-1",
    paymentMethod: "GOLIS",
    recurrenceEnabled: "on",
  }))
    form.set(key, value);
  return { exports, form, effects, events, errors, logs, writes, flushed: () => flushed };
}

const cases = [
  [
    "invoice",
    "src/app/admin/(suppliers)/supplier-invoices/actions.ts",
    "createManualSupplierInvoiceDraftAction",
    "supplier_invoice_draft_created",
  ],
  ["inventory", "src/app/inventory/actions.ts", "takeSupplyInventory", "inventory_taken"],
];

for (const [name, file, action, eventName] of cases) {
  for (const failAnalytics of [false, true]) {
    test(`${name} responds before analytics; delivery ${failAnalytics ? "failure is isolated" : "preserves the event"}`, async () => {
      const f = fixture(file, { failAnalytics });
      const result = await f.exports[action](f.form);
      assert.ok(result.ok === true || result.message === "Invoice draft created.");
      assert.equal(f.writes.length, 1);
      assert.equal(f.events.length, 0);
      assert.equal(f.flushed(), 0);
      assert.equal(f.effects.length, 1);
      await f.effects[0]();
      assert.equal(f.events[0].event, eventName);
      assert.equal(f.events[0].distinctId, "staff-1");
      assert.equal(f.flushed(), 1);
      assert.equal(f.errors.length, failAnalytics ? 1 : 0);
    });
  }
  test(`${name} does not schedule success analytics after a failed write`, async () => {
    const f = fixture(file, { failWrite: true });
    if (action === "createManualSupplierInvoiceDraftAction") {
      await assert.rejects(f.exports[action](f.form), /Write failed/);
    } else if (action === "pay") {
      await assert.rejects(f.exports[action](f.form), /payment_failed/);
    } else {
      assert.equal((await f.exports[action](f.form)).ok, false);
    }
    assert.equal(f.effects.length, 0);
  });
  test(`${name} tolerates analytics being disabled`, async () => {
    const f = fixture(file, { analyticsEnabled: false });
    if (action === "pay") await assert.rejects(f.exports[action](f.form), /payment_saved/);
    else await f.exports[action](f.form);
    await f.effects[0]();
    assert.equal(f.events.length, 0);
    assert.equal(f.flushed(), 0);
  });
}
