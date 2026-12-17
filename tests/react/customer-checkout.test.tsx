import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { render, fireEvent, screen, waitFor, act, loadReactModule, json } from "./test-utils.mjs";
import { CUSTOMER_ORDER_STAGES } from "../../src/lib/customer/customer-order-progress";

const file = "src/components/customer/CustomerCheckoutPageClient.tsx";
const checkout = {
  id: "checkout-1",
  amount: 12.5,
  payerPhone: "907028702",
  status: "PENDING",
  expiresAt: "2026-11-27T09:00:00Z",
  orderNumber: 42,
  paymentReceived: false,
  orderType: "DINE_IN",
  tableName: "Table 1",
  stage: CUSTOMER_ORDER_STAGES[0].key,
};

test("payment instructions retain the amount, Android dialer, copy action, and polling cleanup", async () => {
  const copied: string[] = [];
  const loaded = loadReactModule(file, {
    fetch: async () => json({ checkout }),
    navigator: {
      userAgent: "Android",
      clipboard: { writeText: async (value: string) => copied.push(value) },
    },
  });
  const Page = loaded.default as React.ComponentType<{ checkoutId: string }>;
  const view = render(<Page checkoutId="checkout-1" />);
  await screen.findByText("$12.50");
  assert.match(screen.getByLabelText("Mobile money payment code").textContent ?? "", /12\.5/);
  assert.match(screen.getByRole("link", { name: "Pay Now" }).getAttribute("href") ?? "", /^tel:/);
  fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
  await waitFor(() => assert.equal(copied.length, 1));
  assert.equal(copied[0], screen.getByLabelText("Mobile money payment code").textContent);
  assert.equal(loaded.intervals[0].delay, 3000);
  await act(async () => {
    loaded.intervals[0].callback();
  });
  assert.match(
    screen.getByRole("status").textContent ?? "",
    /Checking for your mobile money payment/,
  );
  view.unmount();
  assert.deepEqual(loaded.clearedIntervals, [loaded.intervals[0].id]);
});

for (const [status, expected] of [
  ["REVIEW", "Staff review requested"],
  ["PAYMENT_RECEIVED", "Payment received. Confirming your order"],
  ["PAID", "Paid. Order #42"],
  ["NEEDS_HELP", "Staff need to finish your order"],
  ["EXPIRED", "This payment window expired"],
]) {
  test(`checkout status ${status} retains its message and payment-code visibility`, async () => {
    const loaded = loadReactModule(file, {
      fetch: async () => json({ checkout: { ...checkout, status } }),
    });
    const Page = loaded.default as React.ComponentType<{ checkoutId: string }>;
    render(<Page checkoutId="checkout-1" />);
    await waitFor(() =>
      assert.match(
        screen.getByRole("status").textContent ?? "",
        new RegExp(expected.replaceAll(".", "\\.")),
      ),
    );
    assert.equal(
      Boolean(screen.queryByLabelText("Mobile money payment code")),
      status === "REVIEW",
    );
  });
}

test("a delivered order returns to the menu after the existing five-second delay", async () => {
  const timeouts: Array<() => void> = [];
  const loaded = loadReactModule(file, {
    fetch: async () => json({ checkout: { ...checkout, status: "PAID", stage: "DELIVERED" } }),
    onTimeout: (callback: () => void, delay: number) => {
      if (delay === 5000) timeouts.push(callback);
    },
  });
  const Page = loaded.default as React.ComponentType<{ checkoutId: string }>;
  render(<Page checkoutId="checkout-1" />);
  await screen.findByRole("link", { name: "Back to menu" });
  assert.equal(timeouts.length, 1);
  await act(async () => {
    timeouts[0]();
  });
  assert.deepEqual(loaded.navigation[0], ["replace", "/customer"]);
});

test("an older polling response cannot replace newer payment confirmation", async () => {
  const pending: Array<(value: ReturnType<typeof json>) => void> = [];
  const loaded = loadReactModule(file, {
    fetch: () => new Promise((resolve) => pending.push(resolve)),
  });
  const Page = loaded.default as React.ComponentType<{ checkoutId: string }>;
  render(<Page checkoutId="checkout-1" />);
  await waitFor(() => assert.equal(pending.length, 1));
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await waitFor(() => assert.equal(pending.length, 2));
  await act(async () => {
    pending[1](json({ checkout: { ...checkout, status: "PAID" } }));
  });
  await screen.findByRole("heading", { name: "Your order" });
  await act(async () => {
    pending[0](json({ checkout }));
  });
  assert.equal(screen.queryByRole("heading", { name: "Pay for your order" }), null);
});

test("requesting staff review uses the same endpoint and refreshes the checkout", async () => {
  const requests: Array<{ url: string; method?: string }> = [];
  const loaded = loadReactModule(file, {
    fetch: async (url: string, init?: RequestInit) => {
      requests.push({ url, method: init?.method });
      return url.endsWith("/review")
        ? json({})
        : json({
            checkout: {
              ...checkout,
              status: requests.some((r) => r.method === "POST") ? "REVIEW" : "PENDING",
            },
          });
    },
  });
  const Page = loaded.default as React.ComponentType<{ checkoutId: string }>;
  render(<Page checkoutId="checkout-1" />);
  fireEvent.click(await screen.findByRole("button", { name: /I paid/ }));
  await waitFor(() =>
    assert.ok(
      requests.some(
        (r) => r.url === "/api/customer/checkouts/checkout-1/review" && r.method === "POST",
      ),
    ),
  );
  await waitFor(() =>
    assert.match(screen.getByRole("status").textContent ?? "", /Staff review requested/),
  );
});
