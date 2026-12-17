import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { render, fireEvent, screen, waitFor, loadReactModule } from "./test-utils.mjs";

const dailyData = {
  locked: false,
  status: "OPEN",
  day: { salaryAmount: 20, salaryOverridden: false, manualExpenses: [] },
  salaryPaid: false,
  missingWaiters: [],
  waiterBalanceDateKey: "2026-11-25",
  endDayCash: 100,
  paidRevenueFunded: 10,
  paidSavingsFunded: 5,
  unpaidRequired: 20,
  summary: {
    projectedRemaining: 65,
    cashAvailableNow: 90,
    savingsUsed: 5,
    additionalSavingsRequired: 0,
  },
  supplierAccounts: [],
  obligations: [],
  supplyObligations: [],
  paidBreakdownRows: [],
  paidBreakdownTotals: { savingsUsed: 5, totalPaid: 15 },
  savingsAccountBalance: 50,
  dailySavingsDeposited: 0,
  savingsDeposits: [],
};

async function daily(data: unknown) {
  const permissions: string[] = [];
  const loaded = loadReactModule("src/app/admin/(operations)/daily-cash/page.tsx", {
    overrides: {
      "@/lib/daily-cash/service": { getDailyCash: async () => data },
      "@/lib/auth/require-permission": {
        requirePermission: async (permission: string) => permissions.push(permission),
      },
    },
  });
  const Page = loaded.default as (props: {
    searchParams: Promise<{ date: string }>;
  }) => Promise<React.ReactElement>;
  const view = render(await Page({ searchParams: Promise.resolve({ date: "2026-11-26" }) }));
  return { ...loaded, view, permissions };
}

test("daily cash keeps its permission gate, totals, date, and salary action", async () => {
  const f = await daily(dailyData);
  assert.equal(f.permissions.length, 1);
  assert.ok(screen.getAllByText("$15.00").length > 0);
  assert.ok(screen.getAllByText("$65.00").length > 0);
  const button = screen.getByRole("button", { name: "Pay salary" });
  const form = button.closest("form")!;
  const date = new FormData(form).get("date");
  assert.equal(date, (screen.getByLabelText("Business day") as HTMLInputElement).value);
  fireEvent.submit(form);
  await waitFor(() => assert.equal(f.actions[0]?.name, "paySalaryAction"));
  assert.equal((f.actions[0].args[0] as FormData).get("date"), date);
  assert.ok(screen.getByRole("button", { name: "Close day" }));
});

test("locked days retain the warning and hide financial mutation controls", async () => {
  const f = await daily({
    ...dailyData,
    locked: true,
    status: "LOCKED",
    missingWaiters: [{ fullName: "Amina" }],
  });
  assert.ok(screen.getByText("Day locked"));
  assert.ok(screen.getByText(/Missing waiter end-day amounts.*Amina/));
  for (const name of [
    "Pay salary",
    "Override",
    "Pay supplier",
    "Add expense",
    "Close day",
    "Move to savings",
  ]) {
    assert.equal(screen.queryByRole("button", { name }), null);
  }
  assert.equal(f.view.container.querySelector("form[action]"), null);
});

test("finalized days can re-close, while missing salary setup shows the setup notice", async () => {
  const f = await daily({ ...dailyData, status: "FINALIZED", salaryPaid: true });
  assert.ok(screen.getByRole("button", { name: "Re-close day" }));
  assert.equal(screen.queryByRole("button", { name: "Pay salary" }), null);
  f.view.unmount();
  await daily(null);
  assert.ok(screen.getByText("Salary setup required"));
  assert.equal(screen.queryByRole("button", { name: "Close day" }), null);
});

const invoice = {
  id: "invoice-1",
  invoiceNumber: 123,
  status: "DRAFT",
  source: "MANUAL",
  supplier: { name: "Supplier One", contactName: "Amina", phone: "907028702", email: null },
  purchaseOrder: null,
  createdBy: { fullName: "Cashier" },
  finalizedBy: null,
  invoiceDate: new Date("2026-11-26T00:00:00Z"),
  dueDate: new Date("2026-11-30T00:00:00Z"),
  supplierReference: "REF-1",
  notes: "Deliver in morning",
  totalAmount: 10,
  items: [
    {
      id: "item-1",
      itemName: "Tea",
      itemUnit: "packet",
      quantity: 4,
      unitPrice: 2.5,
      lineTotal: 10,
      notes: "Black tea",
    },
  ],
  installments: [
    {
      id: "inst-1",
      sequence: 1,
      dueDate: new Date("2026-11-30T00:00:00Z"),
      amount: 10,
      paidAmount: 0,
      status: "UNPAID",
    },
  ],
  bill: null,
};

async function printable(value: unknown) {
  const calls: unknown[][] = [];
  const loaded = loadReactModule("src/app/print/supplier-invoices/[id]/page.tsx", {
    overrides: {
      "@/lib/auth/require-permission": {
        requirePermission: async (...args: unknown[]) => calls.push(["permission", ...args]),
      },
      "@/lib/prisma": {
        prisma: {
          supplierInvoice: {
            findUnique: async (...args: unknown[]) => {
              calls.push(["invoice", ...args]);
              return value;
            },
          },
        },
      },
    },
  });
  const Page = loaded.default as (props: {
    params: Promise<{ id: string }>;
  }) => Promise<React.ReactElement>;
  render(await Page({ params: Promise.resolve({ id: "invoice-1" }) }));
  return { calls };
}

test("print invoice preserves its permission, item totals, dates, and draft watermark", async () => {
  const f = await printable(invoice);
  assert.equal(f.calls[0][0], "permission");
  assert.equal(f.calls[1][0], "invoice");
  assert.equal((f.calls[1][1] as { where: { id: string } }).where.id, "invoice-1");
  assert.equal(screen.getAllByText("DRAFT").length, 2);
  assert.ok(screen.getByText("Tea"));
  assert.ok(screen.getAllByText("$10.00").length >= 2);
  assert.ok(screen.getAllByText("November 30, 2026").length >= 1);
  assert.ok(screen.getByText("Deliver in morning"));
});

test("paid print invoices show paid-in-full and omit empty installments", async () => {
  await printable({
    ...invoice,
    status: "FINALIZED",
    installments: [],
    bill: { status: "PAID", dueDate: invoice.dueDate, totalAmount: 10, paidAmount: 10 },
  });
  assert.ok(screen.getByText("Paid in full"));
  assert.equal(screen.queryByText("DRAFT"), null);
  assert.equal(screen.queryByText("Payment installments"), null);
});
