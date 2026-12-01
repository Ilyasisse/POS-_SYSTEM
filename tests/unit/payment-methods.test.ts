import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { Prisma } from "@prisma/client";
import ts from "typescript";

import {
  isPosPaymentMethod,
  isReceiptMatchPaymentMethod,
  POS_PAYMENT_METHODS,
  remainingPaymentAmount,
} from "../../src/lib/payments/payment-methods";

const cashierActionCode = ts.transpileModule(
  readFileSync(new URL("../../src/app/cashier/actions.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;

async function runCashSettlement(confirmedAmount: string) {
  const events: string[] = [];
  const amounts: number[] = [];
  let paid = 0;
  let destination = "";
  const tx = {
    $queryRaw: async (query: Prisma.Sql) => {
      if (query.sql.includes('"PaymentRequest"')) {
        // A receipt assignment committed while the cashier was waiting for its lock.
        paid = 7;
        events.push("lock payer rows");
      }
    },
    order: {
      findMany: async () => {
        events.push("read balance");
        return [{ id: "order", total: 20, payments: [{ amountPaid: paid }] }];
      },
      updateMany: async () => events.push("close orders"),
    },
    payment: {
      createMany: async ({ data }: { data: Array<{ amountPaid: Prisma.Decimal }> }) => {
        amounts.push(...data.map((payment) => payment.amountPaid.toNumber()));
      },
    },
    paymentRequest: { updateMany: async () => events.push("cancel requests") },
    paymentDeferral: { updateMany: async () => events.push("resolve deferrals") },
    auditLog: { create: async () => events.push("audit") },
  };
  const dependencies = new Map<string, unknown>([
    ["next/cache", { revalidatePath() {} }],
    [
      "next/navigation",
      {
        redirect: (path: string) => {
          destination = path;
        },
      },
    ],
    ["@prisma/client", { Prisma }],
    [
      "@/lib/prisma",
      { prisma: { $transaction: (operation: (value: typeof tx) => unknown) => operation(tx) } },
    ],
    ["@/lib/auth/permissions", { PERMISSIONS: { PAYMENT_TAKE: "take" } }],
    ["@/lib/auth/require-permission", { requirePermission: async () => ({ id: "cashier" }) }],
    ["@/lib/cashier/table-checks", { closeSettledTableChecks: async () => {} }],
    ["@/lib/payments/payment-methods", { isPosPaymentMethod, remainingPaymentAmount }],
    ["@/lib/posthog-server", { getPostHogClient: () => null }],
  ]);
  const exports = {} as { payOpenTableOrdersFromCashier: (form: FormData) => Promise<void> };
  vm.runInNewContext(cashierActionCode, {
    exports,
    require: (name: string) => dependencies.get(name),
    console,
  });
  const form = new FormData();
  form.set("tableId", "table");
  form.set("paymentMethod", "CASH");
  form.set("confirmedAmount", confirmedAmount);
  await exports.payOpenTableOrdersFromCashier(form);
  return { events, amounts, destination };
}

test("cash settlement leaves the table open if a receipt changes the confirmed balance", async () => {
  const result = await runCashSettlement("20.00");
  assert.deepEqual(result.events, ["lock payer rows", "read balance"]);
  assert.deepEqual(result.amounts, []);
  assert.match(result.destination, /table_balance_changed/);
});

test("cash settlement records only the confirmed amount still owed", async () => {
  const result = await runCashSettlement("13.00");
  assert.deepEqual(result.amounts, [13]);
  assert.ok(result.events.includes("close orders"));
  assert.ok(result.events.includes("audit"));
  assert.match(result.destination, /payment_saved/);
});

test("physical cash is a supported POS payment method", () => {
  assert.equal(POS_PAYMENT_METHODS[0], "CASH");
  assert.equal(isPosPaymentMethod("CASH"), true);
});

test("cash settlement records only the remaining order balance", () => {
  assert.equal(remainingPaymentAmount(12.5, [4, 2.25]), 6.25);
  assert.equal(remainingPaymentAmount(10, [10]), 0);
  assert.equal(remainingPaymentAmount(0.3, [0.1, 0.2]), 0);
});

test("cash does not enter the mobile receipt-matching workflow", () => {
  assert.equal(isReceiptMatchPaymentMethod("CASH"), false);
  assert.equal(isReceiptMatchPaymentMethod("GOLIS"), true);
  assert.equal(isPosPaymentMethod("unknown"), false);
});
