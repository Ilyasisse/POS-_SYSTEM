import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import type { InventoryAlert } from "../../src/lib/inventory/inventory";
import {
  renderDailyInventoryDigest,
  renderInventoryAlert,
  type DailySupplyDigestItem,
} from "../../src/lib/inventory/inventory-email";

const options = {
  now: new Date("2026-12-26T22:16:00Z"),
  appBaseUrl: "https://cafe.example.test/",
};

const alert: InventoryAlert = {
  itemName: "Example Supply",
  itemType: "Supply",
  status: "LOW",
  stockQty: 1.25,
  lowStockThreshold: 5,
};

function supply(
  name: string,
  inventoryAlertStatus: DailySupplyDigestItem["inventoryAlertStatus"],
  stockQty: number,
  lowStockThreshold = 4,
  unit = "Box",
): DailySupplyDigestItem {
  return { id: name, name, unit, stockQty, lowStockThreshold, inventoryAlertStatus };
}

function assertOrdered(body: string, labels: string[]) {
  let previous = -1;
  for (const label of labels) {
    const index = body.indexOf(label);
    assert.ok(index > previous, `Expected "${label}" in order`);
    previous = index;
  }
}

test("immediate LOW alert renders branded HTML and plain text with accurate stock", () => {
  const { html, text } = renderInventoryAlert(alert, options);
  for (const body of [html, text]) {
    for (const fact of [
      "Mash Allah Cafe",
      "LOW STOCK",
      "Example Supply",
      "This supply is below its low stock threshold.",
      "Current stock",
      "1.25",
      "Low threshold",
      "Stock relative to threshold",
      "25%",
      "Restocking recommended",
      "View inventory",
      "https://cafe.example.test/admin/inventory",
      "Dec 27, 2026 · 1:16 AM (UTC+3)",
    ]) {
      assert.ok(body.includes(fact), fact);
    }
  }
  assert.match(html, /width="25%" height="8"/);
  assert.match(html, /@media \(prefers-color-scheme: dark\)/);
  assert.match(html, /background-color:#49260F/);
  assert.doesNotMatch(html, /<script|<link|https?:\/\/(?!cafe\.example\.test)/i);
});

test("immediate alert distinguishes equality, out of stock and product routing", () => {
  const equal = renderInventoryAlert({ ...alert, stockQty: 5 }, options);
  assert.match(equal.text, /LOW STOCK/);
  assert.match(equal.text, /has reached its low stock threshold/);
  assert.match(equal.html, /width="100%" height="8"/);
  assert.match(equal.text, /Stock relative to threshold: 100%/);

  const out = renderInventoryAlert({ ...alert, stockQty: 0, status: "OUT" }, options);
  assert.match(out.html, /OUT OF STOCK/);
  assert.match(out.html, /Immediate attention required/);
  assert.match(out.text, /Current stock: 0/);
  assert.doesNotMatch(out.html, /width="0%" height="8"/);

  const product = renderInventoryAlert(
    { ...alert, itemName: "Example Product", itemType: "Product" },
    options,
  );
  assert.match(product.html, /This product is below/);
  assert.match(product.text, /Product: Example Product/);
  assert.match(product.html, /href="https:\/\/cafe\.example\.test\/admin\/products"/);
  assert.match(product.text, /View inventory: https:\/\/cafe\.example\.test\/admin\/products/);
});

test("digest groups stored statuses and sorts LOW by ratio then name and ID", () => {
  const items = Object.freeze([
    supply("Healthy supply", "OK", 19),
    supply("At threshold supply", "LOW", 4),
    supply("Invalid threshold supply", "LOW", 1, 0),
    { ...supply("Equal ratio supply", "LOW", 2, 4, "Roll"), id: "b" },
    supply("Lowest ratio supply", "LOW", 1.25, 10, "Bag"),
    supply("Empty supply", "OUT", 0),
    { ...supply("Equal ratio supply", "LOW", 3, 6, "Crate"), id: "a" },
    supply("Alpha supply", "LOW", 1, 2, "Bottle"),
  ]);
  const { html, text } = renderDailyInventoryDigest(items, options);
  const ordered = [
    "Empty supply",
    "Lowest ratio supply",
    "Alpha supply",
    "3 Crate",
    "2 Roll",
    "At threshold supply",
    "Invalid threshold supply",
  ];
  for (const body of [html, text]) {
    assertOrdered(body, ordered);
    assert.doesNotMatch(body, /Healthy supply/);
    assert.match(body, /7 supplies require your attention today/);
    assert.match(body, /AT THRESHOLD/);
    assert.match(body, /1\.25 Bag/);
    assert.match(body, /Threshold: 10 Bag/);
    assert.match(body, /0 Box/);
    assert.match(body, /Manage inventory/);
    assert.match(body, /Dec 27, 2026 · 1:16 AM \(UTC\+3\)/);
  }
  assert.match(text, /Total alerts: 7 · Out of stock: 1 · Low stock: 6/);
  assert.match(html, />7<\/p>\s*<p[^>]*>Total alerts/);
  assert.match(html, />1<\/p>\s*<p[^>]*>Out of stock/);
  assert.match(html, />6<\/p>\s*<p[^>]*>Low stock/);
  assert.match(html, /width="12\.5%" height="8"/);
  assert.match(html, /href="https:\/\/cafe\.example\.test\/admin\/inventory"/);
  assert.equal(items[0].name, "Healthy supply");
  assert.equal(items[1].name, "At threshold supply");
});

test("healthy digest stays reassuring, and a single alert omits the empty group", () => {
  for (const items of [[], [supply("Healthy supply", "OK", 19)]]) {
    const { html, text } = renderDailyInventoryDigest(items, options);
    assert.match(html, /All internal supplies are OK/);
    assert.match(html, /No restocking alerts today/);
    assert.match(text, /Total alerts: 0 · Out of stock: 0 · Low stock: 0/);
    assert.doesNotMatch(html, /<h2|Immediate attention required/);
  }
  const { html, text } = renderDailyInventoryDigest([supply("Empty supply", "OUT", 0)], options);
  assert.match(html, /1 supply requires your attention/);
  assert.equal(html.match(/<h2/g)?.length, 1);
  assert.doesNotMatch(text, /\nLow stock\n/);
});

test("threshold meters clamp visual widths and tolerate invalid ratios", () => {
  for (const [stockQty, lowStockThreshold] of [
    [0, 0],
    [1, -1],
    [NaN, 4],
    [Infinity, 4],
    [1, Infinity],
    [Number.MAX_VALUE, Number.MIN_VALUE],
  ]) {
    const { html, text } = renderInventoryAlert({ ...alert, stockQty, lowStockThreshold }, options);
    assert.match(text, /Stock relative to threshold: Unavailable/);
    assert.doesNotMatch(html, /class="email-warning"[^>]*line-height:8px|NaN|Infinity/);
  }
  const negative = renderInventoryAlert({ ...alert, status: "OUT", stockQty: -0.5 }, options);
  assert.match(negative.text, /Current stock: -0\.5/);
  assert.match(negative.text, /Stock relative to threshold: -10%/);
  assert.doesNotMatch(negative.html, /width="-?\d+(?:\.\d+)?%" height="8"/);

  const above = renderInventoryAlert({ ...alert, stockQty: 7.5 }, options);
  assert.match(above.text, /Stock relative to threshold: 150%/);
  assert.match(above.html, /width="100%" height="8"/);
  assert.doesNotMatch(above.html, /width="150%"/);
});

test("HTML escapes dynamic text, and invalid origins omit both CTAs", () => {
  const name = '<img src=x onerror="alert(1)"> & Flour';
  const unit = "Bag \"<&'";
  const immediate = renderInventoryAlert({ ...alert, itemName: name }, options);
  const daily = renderDailyInventoryDigest([supply(name, "LOW", 1, 4, unit)], options);
  for (const { html, text } of [immediate, daily]) {
    assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt; &amp; Flour/);
    assert.doesNotMatch(html, /<img/);
    assert.ok(text.includes(name));
  }
  assert.match(daily.html, /Bag &quot;&lt;&amp;&#39;/);
  assert.ok(daily.text.includes(unit));

  for (const appBaseUrl of [
    undefined,
    "",
    "/inventory",
    "http://cafe.example.test",
    "javascript:alert(1)",
    "https://user:pass@cafe.example.test",
    "https://cafe.example.test/admin",
    "https://cafe.example.test/?key=value",
    "https://cafe.example.test/#fragment",
    'https://cafe.example.test/" onclick="alert(1)',
    "https://cafe.example.test\\other.example.test",
  ]) {
    const config = { ...options, appBaseUrl };
    for (const { html, text } of [
      renderInventoryAlert(alert, config),
      renderDailyInventoryDigest([], config),
    ]) {
      assert.doesNotMatch(html, /href=/);
      assert.doesNotMatch(text, /View inventory|Manage inventory/);
    }
  }
});

test("existing senders pass HTML and text to Resend with the original subjects and addressing", async () => {
  type EmailPayload = { from: string; to: string; subject: string; html: string; text: string };
  const sent: EmailPayload[] = [];
  const from = "alerts@example.test";
  const to = "inventory@example.test";
  const senders = {} as typeof import("../../src/lib/inventory/inventory");
  const dependencies: Record<string, unknown> = {
    "@prisma/client": {},
    "@/lib/prisma": {
      prisma: { inventorySupply: { findMany: async () => [] } },
    },
    "@/lib/inventory/inventory-domain": {},
    "@/lib/inventory/inventory-email": { renderInventoryAlert, renderDailyInventoryDigest },
    "@/lib/inventory/stock-ledger": {},
    resend: {
      Resend: class {
        emails = {
          send: async (payload: EmailPayload) => {
            sent.push(payload);
            return { error: null };
          },
        };
      },
    },
  };
  const { outputText } = ts.transpileModule(
    readFileSync("src/lib/inventory/inventory.ts", "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  );
  vm.runInNewContext(outputText, {
    exports: senders,
    require(name: string) {
      assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
      return dependencies[name];
    },
    process: {
      env: {
        RESEND_API_KEY: "synthetic",
        INVENTORY_ALERT_EMAIL_FROM: from,
        INVENTORY_ALERT_EMAIL_TO: to,
        APP_BASE_URL: options.appBaseUrl,
        NODE_ENV: "production",
      },
    },
  });

  const immediate = await senders.sendInventoryAlerts([
    alert,
    { ...alert, status: "OUT", stockQty: 0 },
  ]);
  assert.deepEqual({ ...immediate }, { attempted: 2, sent: 2, failed: 0, skipped: false });

  const daily = await senders.sendDailyInventorySupplyDigest();
  assert.deepEqual({ ...daily }, { sent: true, lowStockCount: 0, outOfStockCount: 0 });
  assert.deepEqual(
    sent.map((email) => email.subject),
    ["Inventory Alert: LOW STOCK", "Inventory Alert: OUT OF STOCK", "Daily Inventory Alert"],
  );

  for (const email of sent) {
    assert.equal(email.from, from);
    assert.equal(email.to, to);
    assert.match(email.html, /href="https:\/\/cafe\.example\.test\/admin\/inventory"/);
    assert.match(email.text, /https:\/\/cafe\.example\.test\/admin\/inventory/);
  }
  assert.match(sent[2].html, /All internal supplies are OK/);
  assert.match(sent[2].text, /All internal supplies are OK/);
});
