import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function fixture({ count = 101, authorized = true } = {}) {
  const calls = [];
  const entries = Array.from({ length: count }, (_, index) => ({
    id: String(index),
    amount: "5.20",
  }));
  const source = ts.transpileModule(
    readFileSync("src/app/api/cashier/customer-checkouts/route.ts", "utf8"),
    {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    },
  ).outputText;
  const exports = {};
  const dependencies = {
    "next/server": { NextResponse: { json: (body, options) => ({ body, ...options }) } },
    "@/lib/prisma": {
      prisma: {
        customerCheckout: {
          findMany: async (query) => {
            calls.push({ table: "checkouts", query });
            return entries;
          },
        },
        mobileMoneyReceipt: {
          findMany: async (query) => {
            calls.push({ table: "receipts", query });
            return entries;
          },
        },
      },
    },
    "@/lib/payments/payment-receipt-route-auth": {
      currentPaymentReceiptUser: async () => (authorized ? { id: "cashier" } : null),
      canTakePayment: () => true,
      canManagePaymentReceipts: () => false,
    },
  };
  vm.runInNewContext(source, {
    exports,
    URL,
    require: (name) => {
      assert.ok(name in dependencies, name);
      return dependencies[name];
    },
  });
  return {
    calls,
    get: (query) =>
      exports.GET(new Request("http://localhost/api/cashier/customer-checkouts?" + query)),
  };
}

test("checkout and receipt pages use independent offsets and a continuation sentinel", async () => {
  const f = fixture();
  const result = await f.get("checkoutPage=1&receiptPage=2");
  const checkout = f.calls.find((call) => call.table === "checkouts").query;
  const receipts = f.calls.find((call) => call.table === "receipts").query;
  assert.equal(checkout.skip, 100);
  assert.equal(receipts.skip, 200);
  assert.equal(receipts.take, 101);
  assert.deepEqual(structuredClone(receipts.orderBy), [{ receivedAt: "asc" }, { id: "asc" }]);
  assert.equal(receipts.where.assignedOrderId, null);
  assert.equal(receipts.where.assignedPaymentRequestId, null);
  assert.equal(result.body.receipts.length, 100);
  assert.equal(result.body.checkouts.length, 100);
  assert.equal(result.body.hasMoreReceipts, true);
  assert.equal(result.body.hasMoreCheckouts, true);
  assert.equal(result.body.receipts[0].amount, 5.2);
});

test("invalid pages default to zero, large pages are bounded, and final pages stop", async () => {
  for (const query of ["receiptPage=-1", "receiptPage=abc", "receiptPage=1.5"]) {
    const f = fixture({ count: 100 });
    const result = await f.get(query);
    assert.equal(f.calls.find((call) => call.table === "receipts").query.skip, 0);
    assert.equal(result.body.hasMoreReceipts, false);
  }
  const f = fixture({ count: 0 });
  assert.equal((await f.get("receiptPage=10001")).body.hasMoreReceipts, false);
  assert.equal(f.calls.find((call) => call.table === "receipts").query.skip, 1000000);
});

test("unauthorized receipt paging never reads the database", async () => {
  const f = fixture({ authorized: false });
  assert.equal((await f.get("receiptPage=2")).status, 401);
  assert.equal(f.calls.length, 0);
});
