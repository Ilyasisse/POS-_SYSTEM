import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { render, fireEvent, screen, waitFor, loadReactModule, json } from "./test-utils.mjs";

function fixture() {
  const requests: Array<{ url: string; body?: Record<string, unknown> }> = [];
  const checkout = {
    id: "checkout-1",
    customerName: "Test Customer",
    payerPhone: "907028702",
    amount: 10,
    status: "PENDING",
    receiptId: null,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 600000).toISOString(),
  };
  const receipt = {
    id: "receipt-1",
    amount: 10,
    providerReference: "12345",
    counterpartyLabel: "Test Customer",
    counterpartyIdentifiers: ["907028702"],
    rawMessage: "SAHAL incoming",
    transactionAt: new Date().toISOString(),
  };
  const loaded = loadReactModule("src/components/cashier/CustomerCheckoutReview.tsx", {
    fetch: async (url: string, init?: RequestInit) => {
      requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return init?.method === "POST"
        ? json({ ok: true })
        : json({
            checkouts: [checkout],
            receipts: [receipt],
            hasMoreCheckouts: true,
            hasMoreReceipts: true,
            canManage: true,
          });
    },
  });
  const Review = loaded.default as React.ComponentType<{ admin?: boolean }>;
  const view = render(<Review admin />);
  return { ...loaded, requests, view };
}

test("review requires confirmation and a reason, then assigns the selected receipt", async () => {
  const f = fixture();
  await waitFor(() => assert.equal(screen.getAllByRole("radio").length, 2));
  for (const radio of screen.getAllByRole("radio")) fireEvent.click(radio);
  const submit = screen.getByRole("button", {
    name: "Assign receipt and finish paid order",
  }) as HTMLButtonElement;
  assert.equal(submit.disabled, true);
  assert.ok(screen.getByText(/Amounts match/));
  assert.ok(screen.getByText(/at least two words match/));
  fireEvent.change(screen.getByLabelText("Review reason (required)"), {
    target: { value: "Checked the original SMS" },
  });
  assert.equal(submit.disabled, true);
  fireEvent.click(screen.getByRole("checkbox"));
  assert.equal(submit.disabled, false);
  fireEvent.click(submit);
  await waitFor(() => assert.ok(f.requests.some((r) => r.url.endsWith("/checkout-1/assign"))));
  assert.deepEqual(f.requests.find((r) => r.url.endsWith("/assign"))?.body, {
    receiptId: "receipt-1",
    reason: "Checked the original SMS",
  });
  await waitFor(() =>
    assert.equal(
      screen.queryByRole("button", { name: "Assign receipt and finish paid order" }),
      null,
    ),
  );
  assert.equal(f.toasts[0]?.tone, "success");
  assert.equal(f.intervals[0].delay, 5000);
});

test("changing checkout pages resets the selection and uses the next page query", async () => {
  const f = fixture();
  await waitFor(() => assert.equal(screen.getAllByRole("radio").length, 2));
  for (const radio of screen.getAllByRole("radio")) fireEvent.click(radio);
  fireEvent.click(screen.getAllByRole("button", { name: "Next" })[0]);
  await waitFor(() =>
    assert.ok(f.requests.some((r) => r.url.includes("checkoutPage=1&receiptPage=0"))),
  );
  assert.equal(
    screen.queryByRole("button", { name: "Assign receipt and finish paid order" }),
    null,
  );
  f.view.unmount();
  assert.ok(f.clearedIntervals.includes(f.intervals[0].id));
});
