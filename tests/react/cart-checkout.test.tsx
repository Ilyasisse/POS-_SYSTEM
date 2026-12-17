import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import {
  render,
  fireEvent,
  screen,
  within,
  waitFor,
  loadReactModule,
  json,
} from "./test-utils.mjs";

const tea = {
  id: "tea",
  name: "Tea",
  price: 2.5,
  isPopular: false,
  description: "Fresh tea",
  category: { id: "drinks", name: "Drinks", station: "KITCHEN" },
  modifierGroups: [],
};
const catalog = {
  productsAll: [tea],
  categories: [{ id: "drinks", name: "Drinks", station: "KITCHEN" }],
  baristas: [],
  loading: false,
  error: "",
};
const overrides = {
  "@/hooks/customer/useCustomerOrderData": { useCustomerOrderData: () => catalog },
  "@/hooks/waiter/useWaiterData": { useWaiterData: () => catalog },
  "@/components/mode-toggle": { ModeToggle: () => <button type="button">Theme</button> },
};

function customer(authState = "customer", failAttempts = 0) {
  const payloads: Array<Record<string, unknown>> = [];
  const loaded = loadReactModule("src/components/customer/CustomerOrderPage.tsx", {
    overrides,
    fetch: async (url: string, init?: RequestInit) => {
      if (url === "/api/customer/tables")
        return json({ tables: [{ id: "table-1", name: "Table 1" }] });
      if (url !== "/api/customer/checkouts" || init?.method !== "POST")
        throw new Error("Unexpected URL " + url);
      payloads.push(JSON.parse(String(init.body)));
      return payloads.length <= failAttempts
        ? json({ error: "Network temporarily unavailable" }, false)
        : json({ checkout: { id: "checkout-1" } });
    },
  });
  const Page = loaded.default as React.ComponentType<{ authState: string; accountName: string }>;
  const view = render(
    <Page authState={authState} accountName={authState === "customer" ? "Test Customer" : ""} />,
  );
  return { ...loaded, payloads, view };
}

async function addAndOpenCart() {
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await screen.findByRole("button", { name: "Checkout" });
}

test("checkout retries reuse the key until the cart changes and preserve the API payload", async () => {
  const f = customer("customer", 2);
  await addAndOpenCart();
  fireEvent.change(screen.getByLabelText("Payment phone (required)"), {
    target: { value: "907028702" },
  });
  fireEvent.click(screen.getByLabelText("To go"));
  fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
  await screen.findByText("Network temporarily unavailable");
  assert.equal(f.payloads.length, 1);
  assert.equal(f.payloads[0].customerName, "Test Customer");
  assert.equal(f.payloads[0].paymentPhone, "907028702");
  assert.equal(f.payloads[0].orderType, "TAKEOUT");
  assert.equal(f.payloads[0].tableId, null);
  assert.equal((f.payloads[0].items as Array<{ productId: string }>)[0].productId, "tea");
  fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
  await waitFor(() => assert.equal(f.payloads.length, 2));
  assert.equal(f.payloads[0].idempotencyKey, f.payloads[1].idempotencyKey);
  await waitFor(() =>
    assert.equal(
      (screen.getByRole("button", { name: "Checkout" }) as HTMLButtonElement).disabled,
      false,
    ),
  );
  fireEvent.click(screen.getByLabelText("Increase quantity for Tea"));
  fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
  await waitFor(() => assert.equal(f.payloads.length, 3));
  assert.notEqual(f.payloads[2].idempotencyKey, f.payloads[1].idempotencyKey);
  assert.equal((f.payloads[2].items as Array<{ qty: number }>)[0].qty, 2);
  await waitFor(() =>
    assert.deepEqual(f.navigation.at(-1), ["assign", "/customer/checkout/checkout-1"]),
  );
});

test("guest sign-in saves the cart before opening Google", async () => {
  const f = customer("guest");
  await addAndOpenCart();
  fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
  await screen.findByRole("heading", { name: "Sign in to place your order" });
  fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
  await waitFor(() =>
    assert.deepEqual(f.navigation.at(-1), ["assign", "/auth/google/start?next=%2Fcustomer"]),
  );
  const draft = JSON.parse(window.sessionStorage.getItem("customer-order-draft-v1")!);
  assert.equal(draft.items[0].productId, "tea");
  assert.equal(draft.items[0].quantity, 1);
  assert.equal(f.payloads.length, 0);
});

test("blocked accounts retain the checkout warning without submitting an order", async () => {
  const f = customer("blocked");
  await addAndOpenCart();
  fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
  await screen.findByText("This account cannot place customer orders.");
  assert.equal(f.payloads.length, 0);
});

test("draft restoration retains quantities and warns when prices changed", async () => {
  window.sessionStorage.setItem(
    "customer-order-draft-v1",
    JSON.stringify({
      version: 1,
      items: [
        { productId: "tea", quantity: 2, unitPrice: 1, modifiers: [], assignedBaristaId: null },
      ],
      customerName: "Old Customer",
      customerPhone: "907028702",
      orderNote: "",
    }),
  );
  customer();
  await screen.findByRole("dialog", { name: "Your cart" });
  await screen.findByText(/have updated prices/);
  assert.equal(
    (screen.getByLabelText("Name (required)") as HTMLInputElement).value,
    "Test Customer",
  );
  assert.equal(
    (screen.getByLabelText("Payment phone (required)") as HTMLInputElement).value,
    "907028702",
  );
});

for (const orderType of ["DINE_IN", "TAKEOUT"]) {
  test(`cashier ${orderType} retains table/payment details and the success navigation`, async () => {
    const payloads: Array<Record<string, unknown>> = [];
    const urls: string[] = [];
    const loaded = loadReactModule("src/components/cashier/CashierOrderExperience.tsx", {
      overrides,
      fetch: async (url: string, init: RequestInit) => {
        urls.push(url);
        payloads.push(JSON.parse(String(init.body)));
        return json({});
      },
    });
    const Page = loaded.default as React.ComponentType<Record<string, unknown>>;
    render(
      <Page
        tables={[{ id: "table-1", name: "Table 1" }]}
        initialTableId="table-1"
        orderType={orderType}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    const cart = within(screen.getByRole("dialog", { name: "Your cart" }));
    if (orderType === "TAKEOUT")
      fireEvent.change(cart.getByLabelText("Payment method"), { target: { value: "GOLIS" } });
    fireEvent.click(
      cart.getByRole("button", {
        name: orderType === "TAKEOUT" ? "Pay and send to kitchen" : "Send to kitchen",
      }),
    );
    await waitFor(() => assert.equal(payloads.length, 1));
    assert.equal(urls[0], orderType === "TAKEOUT" ? "/api/orders" : "/api/orders/table");
    if (orderType === "TAKEOUT") {
      assert.equal(payloads[0].orderType, "TAKEOUT");
      assert.equal(payloads[0].paymentMethod, "GOLIS");
      assert.equal("tableId" in payloads[0], false);
    } else {
      assert.equal(payloads[0].tableId, "table-1");
    }
    assert.equal(
      (payloads[0].items as Array<{ productId: string; qty: number }>)[0].productId,
      "tea",
    );
    assert.equal((payloads[0].items as Array<{ qty: number }>)[0].qty, 1);
    await waitFor(() =>
      assert.ok(
        loaded.navigation.some(
          (entry) =>
            entry[0] === "push" &&
            entry[1] ===
              `/cashiers?orderStatus=${orderType === "TAKEOUT" ? "takeaway_paid" : "sent"}`,
        ),
      ),
    );
  });
}
