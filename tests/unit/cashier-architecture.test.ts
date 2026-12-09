import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { calculateOutstandingBalance } from "../../src/lib/payments/payment-balance.calculations";
import { groupCashierOpenOrders } from "../../src/lib/cashier/tables/table-checks";
import {
  getCashierBusinessDayRange,
  getPaymentReceiptBusinessDayRange,
  formatCashierBusinessDayRange,
} from "../../src/lib/cashier/cashier-business-day";
import * as messages from "../../src/lib/cashier/shared/cashier-status-messages";

// These adapter tests characterize query shapes/orchestration, not real DB isolation.
function loadModule<T>(path: string, dependencies: Record<string, unknown>): T {
  const output = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(output, {
    exports,
    require: (name: string) => {
      if (name === "server-only") return {};
      if (name in dependencies) return dependencies[name];
      throw new Error(`Unexpected dependency: ${name}`);
    },
    Date,
    Map,
    Set,
  });
  return exports as T;
}

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

test("outstanding balance preserves the original subtraction, zero floor and precision", () => {
  assert.equal(calculateOutstandingBalance(25, 10), 15);
  assert.equal(calculateOutstandingBalance(25, 25), 0);
  assert.equal(calculateOutstandingBalance(25, 30), 0);
  // Characterize existing unrounded display math; do not silently introduce rounding.
  assert.equal(calculateOutstandingBalance(0.3, 0.1 + 0.2), 0);
  assert.equal(calculateOutstandingBalance(1.005, 0), 1.005);
  for (const total of [0, 0.01, 10, 25, 100.005]) {
    for (const paid of [0, 0.01, 10, 25, 100.005]) {
      assert.equal(calculateOutstandingBalance(total, paid), Math.max(0, total - paid));
    }
  }
});

test("cashier and SMS receipt business days retain distinct end times around 7am Nairobi", () => {
  const before = new Date("2026-12-09T03:59:59.999Z");
  const at = new Date("2026-12-09T04:00:00.000Z");
  const range = getCashierBusinessDayRange(before);
  assert.equal(range.start.toISOString(), "2026-12-08T04:00:00.000Z");
  assert.equal(range.end.toISOString(), "2026-12-09T02:00:00.000Z");
  assert.equal(
    getPaymentReceiptBusinessDayRange(before).end.toISOString(),
    "2026-12-09T04:00:00.000Z",
  );
  assert.equal(getCashierBusinessDayRange(at).start.toISOString(), at.toISOString());
  assert.equal(getCashierBusinessDayRange(at).end.toISOString(), "2026-12-10T02:00:00.000Z");
});

type DashboardService = Pick<
  typeof import("../../src/lib/cashier/dashboard/dashboard.service"),
  "getCashierDashboard"
>;
function dashboardFixture(deny = false) {
  let reads = 0;
  const service = loadModule<DashboardService>("src/lib/cashier/dashboard/dashboard.service.ts", {
    "@/lib/auth/permissions": { PERMISSIONS: { ORDER_MANAGE: "manage" } },
    "@/lib/auth/require-permission": {
      requirePermission: async (permission: string) => {
        assert.equal(permission, "manage");
        if (deny) throw new Error("Unauthorized");
        return { id: "cashier", fullName: "Cashier", role: "CASHIER" };
      },
    },
    "@/lib/cashier/cashier-business-day": {
      getCashierBusinessDayRange,
      formatCashierBusinessDayRange,
    },
    "@/lib/cashier/tables/table-checks": { groupCashierOpenOrders },
    "@/lib/payments/equal-bill-split-flag": { canShowEqualBillSplit: async () => false },
    "@/lib/payments/payment-balance.calculations": { calculateOutstandingBalance },
    "@/lib/cashier/shared/cashier-status-messages": messages,
    "./dashboard.queries": {
      getCashierDashboardTables: async () => {
        reads++;
        return [
          [
            {
              id: "table",
              name: "One",
              orders: [
                {
                  id: "round-2",
                  orderNumber: 12,
                  tableCheckId: "check",
                  tableCheckRound: 2,
                  tableCheck: { checkNumber: 11 },
                  total: 5,
                  payments: [{ amountPaid: 10 }],
                  createdAt: new Date("2026-12-09T05:05:00Z"),
                  cashier: null,
                  orderItems: [],
                },
                {
                  id: "round-1",
                  orderNumber: 11,
                  tableCheckId: "check",
                  tableCheckRound: 1,
                  tableCheck: { checkNumber: 11 },
                  total: 25,
                  payments: [{ amountPaid: 10 }],
                  createdAt: new Date("2026-12-09T05:00:00Z"),
                  cashier: { fullName: "Cashier" },
                  orderItems: [],
                },
              ],
            },
          ],
          [{ id: "available", name: "Two" }],
        ];
      },
    },
  });
  return { service, reads: () => reads };
}

test("dashboard keeps partial payments, zero floor per order, check rounds and notice priority", async () => {
  const fixture = dashboardFixture();
  const result = await fixture.service.getCashierDashboard(
    Promise.resolve({
      paymentStatus: "payment_saved",
      transferStatus: "table_moved",
      orderStatus: "sent",
    }),
  );
  assert.equal(fixture.reads(), 1);
  const checks = result.openChecksByTable.get("table")!;
  assert.equal(checks.length, 1);
  assert.equal(checks[0].total, 15);
  assert.equal(result.tableTotals.get("table"), 15);
  assert.deepEqual(
    checks[0].rounds.map((round) => round.id),
    ["round-1", "round-2"],
  );
  assert.equal(result.notice?.message, messages.getPaymentStatusMessage("payment_saved")?.message);
  assert.equal(result.showEqualSplit, false);
  const fallback = await fixture.service.getCashierDashboard(
    Promise.resolve({
      paymentStatus: "unknown",
      transferStatus: "table_moved",
      orderStatus: "sent",
    }),
  );
  assert.equal(fallback.notice?.message, messages.getTransferStatusMessage("table_moved")?.message);
});

test("dashboard never reads protected table data when authorization fails", async () => {
  const fixture = dashboardFixture(true);
  await assert.rejects(fixture.service.getCashierDashboard(undefined), /Unauthorized/);
  assert.equal(fixture.reads(), 0);
});

test("dashboard preserves occupied and available filters and both query orderings", async () => {
  const calls: unknown[] = [];
  const query = loadModule<typeof import("../../src/lib/cashier/dashboard/dashboard.queries")>(
    "src/lib/cashier/dashboard/dashboard.queries.ts",
    {
      "@/lib/prisma": {
        prisma: {
          table: {
            findMany: async (args: unknown) => {
              calls.push(args);
              return [];
            },
          },
        },
      },
    },
  );
  await query.getCashierDashboardTables();
  const [occupied, available] = plain(calls);
  assert.deepEqual(occupied.where, {
    isActive: true,
    orders: { some: { status: "OPEN", type: "DINE_IN" } },
  });
  assert.deepEqual(available.where, {
    isActive: true,
    orders: { none: { status: "OPEN", type: "DINE_IN" } },
  });
  assert.deepEqual(occupied.orderBy, { name: "asc" });
  assert.deepEqual(occupied.include.orders.orderBy, { createdAt: "desc" });
  assert.deepEqual(occupied.include.orders.include.orderItems.orderBy, { createdAt: "asc" });
  assert.deepEqual(available.select, { id: true, name: true });
});

test("paid order receipts retain search parsing, business-day/all-time filters and 50-result limit", async () => {
  const calls: unknown[] = [];
  let authorized = false;
  const query = loadModule<typeof import("../../src/lib/cashier/receipts/receipts.queries")>(
    "src/lib/cashier/receipts/receipts.queries.ts",
    {
      "@/lib/prisma": {
        prisma: {
          order: {
            findMany: async (args: unknown) => {
              assert.equal(authorized, true);
              calls.push(args);
              return [];
            },
          },
        },
      },
      "@/lib/auth/permissions": { PERMISSIONS: { ORDER_VIEW_ALL: "view" } },
      "@/lib/auth/require-permission": {
        requirePermission: async (permission: string) => {
          assert.equal(permission, "view");
          authorized = true;
        },
      },
      "@/lib/cashier/cashier-business-day": { getCashierBusinessDayRange },
    },
  );
  await query.getPaidOrderReceipts(Promise.resolve({ q: " #123 " }));
  await query.getPaidOrderReceipts(Promise.resolve({ q: "not a number", scope: "all" }));
  await query.getPaidOrderReceipts(Promise.resolve({ q: "#0", scope: "all" }));
  const [today, all, zero] = plain(calls);
  assert.equal(today.where.status, "PAID");
  assert.equal(today.where.orderNumber, 123);
  assert.ok(today.where.closedAt.gte && today.where.closedAt.lt);
  assert.equal(today.take, 50);
  assert.deepEqual(today.orderBy, { closedAt: "desc" });
  assert.deepEqual(all.where, { status: "PAID" });
  assert.deepEqual(zero.where, { status: "PAID" });
});

test("payment-request listing stays scoped to the authenticated cashier and retains partial balances", async () => {
  let where: unknown;
  const query = loadModule<
    typeof import("../../src/lib/cashier/payments/payment-requests.queries")
  >("src/lib/cashier/payments/payment-requests.queries.ts", {
    "@/lib/prisma": {
      prisma: {
        paymentRequest: {
          findMany: async (args: { where: unknown }) => {
            where = args.where;
            return [
              {
                id: "payer",
                expectedAmount: 25,
                payments: [{ amountPaid: 10 }],
                status: "PARTIALLY_MATCHED",
              },
            ];
          },
        },
      },
    },
    "@/lib/payments/payment-balance.calculations": { calculateOutstandingBalance },
  });
  const rows = await query.getCashierPaymentRequests("batch", "cashier-A");
  assert.deepEqual(plain(where), { batchKey: "batch", cashierId: "cashier-A" });
  assert.equal(rows[0].paidAmount, 10);
  assert.equal(rows[0].remainingAmount, 15);
});

test("characterizes existing batch-key reuse without cashier/table binding (separate security follow-up)", async () => {
  let where: unknown;
  const existing = [{ id: "payer-A", cashierId: "cashier-A", tableId: "table-A" }];
  const service = loadModule<
    Pick<
      typeof import("../../src/lib/payments/cashier-payment-requests"),
      "createPaymentRequestBatch"
    >
  >("src/lib/payments/cashier-payment-requests.ts", {
    "@prisma/client": { Prisma: {} },
    "@/lib/prisma": {
      prisma: {
        paymentRequest: {
          findMany: async (args: { where: unknown }) => {
            where = args.where;
            return existing;
          },
        },
      },
    },
    "@/lib/cashier/tables/table-checks": {},
    "@/lib/payments/payment-request-lines": {},
  });
  const result = await service.createPaymentRequestBatch({
    batchKey: "known-batch",
    tableId: "table-B",
    cashier: { id: "cashier-B", fullName: "B" },
    lines: [],
    payLater: false,
  });
  assert.deepEqual(plain(where), { batchKey: "known-batch" });
  assert.equal(result[0].cashierId, "cashier-A");
  assert.equal(result[0].tableId, "table-A");
});
