import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { render, fireEvent, screen, waitFor, loadReactModule, json } from "./test-utils.mjs";

function fixture({ assigned = false, canManage = false, receiptAmount = 10 } = {}) {
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  let rows: Array<Record<string, unknown>> = [];
  const receipt = {
    id: "receipt-1",
    reference: "12345",
    direction: "INCOMING",
    status: assigned ? "ASSIGNED" : "AVAILABLE",
    amount: receiptAmount,
    counterpartyLabel: "Test Customer",
    counterpartyIdentifiers: ["907028702"],
    transactionAt: "2026-11-27T08:00:00Z",
    providerBalance: 100,
    parseError: null,
    assignedByName: "Manager",
    rawMessage: "SAHAL receipt",
    assignment: null,
    customerCheckout: null,
  };
  const loaded = loadReactModule("src/components/cashier/CashierPaymentDialog.tsx", {
    fetch: async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (init?.method === "POST") requests.push({ url, body });
      if (url === "/api/cashier/payment-requests" && init?.method === "POST") {
        rows = (body.lines as Array<Record<string, unknown>>).map((line, index) => ({
          ...line,
          id: "request-" + index,
          paidAmount: 0,
          remainingAmount: line.amount,
          status: "PENDING",
        }));
        return json({ requests: rows });
      }
      if (url.endsWith("/assign")) {
        rows = rows.map((row) => ({
          ...row,
          status: "MATCHED",
          paidAmount: row.amount,
          remainingAmount: 0,
        }));
        return json({});
      }
      if (url.endsWith("/reverse")) return json({});
      if (url.startsWith("/api/cashier/payment-receipts"))
        return json({ receipts: [receipt], canManage });
      if (url.startsWith("/api/cashier/payment-requests?")) return json({ requests: rows });
      throw new Error("Unexpected URL " + url);
    },
  });
  const Dialog = loaded.default as React.ComponentType<{
    tableId: string;
    tableName: string;
    amountDue: number;
    showEqualSplit: boolean;
  }>;
  const view = render(
    <Dialog tableId="table-1" tableName="Table 1" amountDue={10} showEqualSplit />,
  );
  fireEvent.click(screen.getByRole("button", { name: /Take payment/ }));
  return { ...loaded, requests, view };
}

async function startSinglePayer() {
  fireEvent.change(screen.getByLabelText("Payer 1 payment method"), { target: { value: "GOLIS" } });
  fireEvent.change(screen.getByLabelText("Payer 1 name"), { target: { value: "Test Customer" } });
  fireEvent.change(screen.getByLabelText("Payer 1 phone"), { target: { value: "907028702" } });
  fireEvent.click(screen.getByRole("button", { name: "Start payment check" }));
  await screen.findByRole("tab", { name: /Available/ });
}

test("equal shares preserve the full balance and submit the original payment payload", async () => {
  const f = fixture();
  fireEvent.change(screen.getByLabelText("Number of people sharing the bill"), {
    target: { value: "3" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create equal shares" }));
  const amounts = [1, 2, 3].map(
    (index) => (screen.getByLabelText(`Payer ${index} amount`) as HTMLInputElement).value,
  );
  assert.equal(
    amounts.reduce((sum, amount) => sum + Math.round(Number(amount) * 100), 0),
    1000,
  );
  for (const index of [1, 2, 3])
    fireEvent.change(screen.getByLabelText(`Payer ${index} payment method`), {
      target: { value: "GOLIS" },
    });
  fireEvent.click(screen.getByRole("button", { name: "Start payment check" }));
  await waitFor(() => assert.equal(f.requests.length, 1));
  assert.equal(f.requests[0].body.tableId, "table-1");
  assert.equal(f.requests[0].body.payLater, false);
  assert.equal((f.requests[0].body.lines as unknown[]).length, 3);
  assert.equal(typeof f.requests[0].body.batchKey, "string");
});

test("a matching receipt assigns to the selected payer and completes the payment", async () => {
  const f = fixture();
  await startSinglePayer();
  fireEvent.click(await screen.findByRole("button", { name: "Assign to Test Customer" }));
  await waitFor(() => assert.ok(f.requests.some((r) => r.url.endsWith("/receipt-1/assign"))));
  assert.deepEqual(f.requests.find((r) => r.url.endsWith("/assign"))?.body, {
    paymentRequestId: "request-0",
  });
  fireEvent.click(await screen.findByRole("button", { name: /Payment confirmed/ }));
  assert.deepEqual(f.navigation[0], ["reload"]);
  assert.equal(f.intervals[0].delay, 2500);
  f.view.unmount();
  assert.deepEqual(f.clearedIntervals, [f.intervals[0].id]);
});

test("receipts larger than the payer balance stay blocked", async () => {
  fixture({ receiptAmount: 11 });
  await startSinglePayer();
  const button = await screen.findByRole("button", { name: "Assign to Test Customer" });
  assert.equal((button as HTMLButtonElement).disabled, true);
  assert.match(screen.getByText(/Receipt is larger/).textContent ?? "", /remaining amount/);
});

test("manager reversal requires a reason and uses the existing reversal endpoint", async () => {
  const f = fixture({ assigned: true, canManage: true });
  await startSinglePayer();
  fireEvent.click(screen.getByRole("tab", { name: /Assigned/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Reverse assignment" }));
  assert.equal(f.requests.filter((r) => r.url.endsWith("/reverse")).length, 0);
  assert.equal(f.toasts.at(-1)?.tone, "warning");
  fireEvent.change(screen.getByLabelText("Reversal reason for 12345"), {
    target: { value: "Wrong payer selected" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Reverse assignment" }));
  await waitFor(() =>
    assert.ok(f.requests.some((r) => r.url === "/api/manager/payment-receipts/receipt-1/reverse")),
  );
  assert.deepEqual(f.requests.find((r) => r.url.endsWith("/reverse"))?.body, {
    reason: "Wrong payer selected",
  });
});
