import assert from "node:assert/strict";
import test from "node:test";
import type { CartLine, Product, StaffSummary } from "@/lib/types";
import { customerReturnPath } from "@/lib/auth/customer-return-path";
import {
  clearCustomerOrderDraft,
  saveCustomerFulfillment,
  restoreCustomerFulfillment,
  restoreCustomerOrderDraft,
  saveCustomerOrderDraft,
} from "@/lib/customer/customer-order-draft";

const storage = new Map<string, string>();
Object.defineProperty(globalThis, "sessionStorage", {
  value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value);
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
  },
  configurable: true,
});

const product: Product = {
  id: "latte",
  name: "Latte",
  price: 5,
  isPopular: false,
  category: { id: "coffee", name: "Coffee", station: "BARISTA" },
  modifierGroups: [
    {
      id: "milk",
      name: "Milk",
      required: true,
      minSelect: 1,
      maxSelect: 1,
      multiple: false,
      options: [{ id: "oat", name: "Oat", price: 1 }],
    },
  ],
};
const baristas: StaffSummary[] = [{ id: "b1", fullName: "Barista One" }];
const cart: CartLine[] = [
  {
    cartKey: "latte__BARISTA__b1__oat:1",
    id: "latte",
    name: "Latte",
    product,
    price: 5,
    finalPrice: 6,
    quantity: 2,
    selectedModifiers: [
      {
        groupId: "milk",
        groupName: "Milk",
        optionId: "oat",
        optionName: "Oat",
        price: 1,
        qty: 1,
      },
    ],
    station: "BARISTA",
    assignedUserId: "b1",
    assignedUserName: "Barista One",
  },
];

test("OAuth return accepts only customer ordering routes", () => {
  assert.equal(customerReturnPath("/customer"), "/customer");
  assert.equal(customerReturnPath("/table/c2lnbmVk.c2lnbmF0dXJl"), "/table/c2lnbmVk.c2lnbmF0dXJl");
  assert.equal(customerReturnPath("/customer/orders"), "/customer/orders");
  for (const value of [
    "//example.com",
    "/customer/../admin",
    "/customer/orders/../admin",
    "/customer/orders?next=https://example.com",
    "/customer/orders/",
    "/admin",
    "https://example.com",
    "/table/code/../admin",
    "/table/code.signature?next=//example.com",
    "/table/%2F%2Fexample.com.signature",
    null,
  ]) {
    assert.equal(customerReturnPath(value), null);
  }
});

test("draft restores configured items and customer fields", () => {
  storage.clear();
  assert.equal(saveCustomerOrderDraft(cart, "Alex", "123", "Less sugar"), true);
  const restored = restoreCustomerOrderDraft([product], baristas);
  assert.ok(restored);
  assert.equal(restored.cart.length, 1);
  assert.equal(restored.cart[0].quantity, 2);
  assert.equal(restored.cart[0].assignedUserId, "b1");
  assert.equal(restored.cart[0].selectedModifiers[0].optionId, "oat");
  assert.equal(restored.customerName, "Alex");
  assert.equal(restored.customerPhone, "123");
  assert.equal(restored.orderNote, "Less sugar");
  assert.equal(restored.skipped, 0);
  assert.equal(restored.repriced, 0);
});

test("draft flags changed prices and drops unavailable choices", () => {
  storage.clear();
  saveCustomerOrderDraft(cart, "Alex", "", "");
  const repriced = restoreCustomerOrderDraft([{ ...product, price: 7 }], baristas);
  assert.ok(repriced);
  assert.equal(repriced.cart[0].finalPrice, 8);
  assert.equal(repriced.repriced, 1);

  const missingBarista = restoreCustomerOrderDraft([product], []);
  assert.ok(missingBarista);
  assert.equal(missingBarista.cart.length, 0);
  assert.equal(missingBarista.skipped, 1);

  const missingModifier = restoreCustomerOrderDraft([{ ...product, modifierGroups: [] }], baristas);
  assert.ok(missingModifier);
  assert.equal(missingModifier.skipped, 1);
  clearCustomerOrderDraft();
  assert.equal(restoreCustomerOrderDraft([product], baristas), null);
});

test("dine-in selection survives OAuth navigation and is cleared with the cart", () => {
  storage.clear();
  saveCustomerFulfillment("DINE_IN", "table-one");
  assert.deepEqual(restoreCustomerFulfillment(), {
    orderType: "DINE_IN",
    tableId: "table-one",
  });
  clearCustomerOrderDraft();
  assert.equal(restoreCustomerFulfillment(), null);
  storage.set("customer-fulfillment-v1", '{"orderType":"DELIVERY","tableId":"table-one"}');
  assert.equal(restoreCustomerFulfillment(), null);
});

test("a QR draft is restored only for the same table", () => {
  storage.clear();
  saveCustomerOrderDraft(cart, "Alex", "", "", "table-one");

  assert.equal(restoreCustomerOrderDraft([product], baristas), null);
  assert.equal(restoreCustomerOrderDraft([product], baristas, "table-two"), null);
  clearCustomerOrderDraft("table-two");
  assert.equal(restoreCustomerOrderDraft([product], baristas, "table-one")?.cart.length, 1);

  clearCustomerOrderDraft();
  assert.equal(restoreCustomerOrderDraft([product], baristas, "table-one"), null);
  saveCustomerOrderDraft(cart, "Alex", "", "");
  assert.equal(restoreCustomerOrderDraft([product], baristas, "table-one"), null);
  assert.equal(restoreCustomerOrderDraft([product], baristas)?.cart.length, 1);
});
