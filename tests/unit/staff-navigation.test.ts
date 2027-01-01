import assert from "node:assert/strict";
import test from "node:test";
import type { Station, UserRole } from "@prisma/client";

import {
  getActiveStaffNavigationGroupKey,
  getNextOpenStaffNavigationGroupKey,
  getStaffNavigationNodesFromItems,
  getVisibleStaffNavigationItems,
  isStaffNavActive,
} from "../../src/components/staff/layout/staff-navigation";

function user(role: UserRole, station: Station | null = null) {
  return { role, station };
}

test("admin navigation is grouped in the intended order", () => {
  const items = getVisibleStaffNavigationItems(user("ADMIN"), "admin");
  const nodes = getStaffNavigationNodesFromItems(items);
  const dashboard = items.find((item) => item.key === "dashboard");

  assert.equal(dashboard?.href, "/admin");

  assert.deepEqual(
    nodes.map((node) => (node.type === "link" ? node.item.key : node.key)),
    ["dashboard", "catalog", "admin-operations", "reports", "administration"],
  );
});

test("frozen supplier routes are hidden from admin navigation", () => {
  const items = getVisibleStaffNavigationItems(user("ADMIN"), "admin");
  assert.equal(
    items.some(
      (item) => item.href.startsWith("/admin/supplier") || item.href.includes("supplier-bills"),
    ),
    false,
  );
  assert.equal(
    getStaffNavigationNodesFromItems(items).some(
      (node) => node.type === "group" && node.key === "suppliers",
    ),
    false,
  );
});

test("customer profiles are grouped with reporting", () => {
  const items = getVisibleStaffNavigationItems(user("ADMIN"), "admin");
  const reports = getStaffNavigationNodesFromItems(items).find(
    (node) => node.type === "group" && node.key === "reports",
  );

  assert.ok(reports && reports.type === "group");
  assert.deepEqual(
    reports.items.map((item) => item.key),
    ["reports", "business-intelligence", "customers"],
  );
});

test("permission filtering removes inaccessible groups and children", () => {
  const cashierItems = getVisibleStaffNavigationItems(user("CASHIER"));
  const nodes = getStaffNavigationNodesFromItems(cashierItems);

  assert.equal(
    nodes.some((node) => node.type === "group" && node.key === "suppliers"),
    false,
  );
  assert.deepEqual(
    cashierItems.map((item) => item.key),
    ["cashier-home", "cashier-order", "cashier-waiter-orders", "customer-checkouts"],
  );
});

test("station filtering keeps only the authorized kitchen destination", () => {
  const items = getVisibleStaffNavigationItems(user("COOK", "FAST_FOOD"));
  const kitchen = getStaffNavigationNodesFromItems(items).find(
    (node) => node.type === "group" && node.key === "kitchen",
  );

  assert.ok(kitchen && kitchen.type === "group");
  assert.deepEqual(
    kitchen.items.map((item) => item.key),
    ["kitchen-home", "kitchen-fast-food"],
  );
});

test("nested pages activate their parent navigation item", () => {
  const items = getVisibleStaffNavigationItems(user("ADMIN"), "admin");
  const nodes = getStaffNavigationNodesFromItems(items);
  const dashboard = items.find((item) => item.key === "dashboard");
  const inventory = items.find((item) => item.key === "inventory");

  assert.ok(dashboard);
  assert.equal(isStaffNavActive("/admin", dashboard), true);
  assert.equal(isStaffNavActive("/admin/categories", dashboard), false);
  assert.ok(inventory);
  assert.equal(isStaffNavActive("/admin/inventory/supply-123", inventory), true);
  assert.equal(
    getActiveStaffNavigationGroupKey("/admin/inventory/supply-123", nodes),
    "admin-operations",
  );
  assert.equal(getActiveStaffNavigationGroupKey("/admin/categories", nodes), "catalog");
  assert.equal(getActiveStaffNavigationGroupKey("/admin", nodes), null);
});

test("selecting a group closes the previous group and toggles itself", () => {
  assert.equal(
    getNextOpenStaffNavigationGroupKey("catalog", "admin-operations"),
    "admin-operations",
  );
  assert.equal(getNextOpenStaffNavigationGroupKey("admin-operations", "admin-operations"), null);
  assert.equal(getNextOpenStaffNavigationGroupKey(null, "administration"), "administration");
});
