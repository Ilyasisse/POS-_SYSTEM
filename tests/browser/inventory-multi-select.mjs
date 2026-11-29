import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";

// Run with Playwright available through NODE_PATH; no app dependency is added.
const requireTool = createRequire(import.meta.url);
const { chromium } = requireTool("playwright");
const output = join(process.cwd(), ".next", "inventory-multi-select-check");
mkdirSync(output, { recursive: true });
const chrome =
  process.env.CHROME_PATH ??
  [
    join(process.env.ProgramFiles ?? "C:/Program Files", "Google/Chrome/Application/chrome.exe"),
    join(process.env.LOCALAPPDATA ?? "", "Google/Chrome/Application/chrome.exe"),
  ].find(existsSync);

// Bundle the actual picker, catalog, sheet and toast components. Only the font
// loader and withdrawal action are substituted; database behavior has SQL tests.
await build({
  stdin: {
    contents: `
      import React, { useState } from "react";
      import { createRoot } from "react-dom/client";
      import InventorySupplyPicker from "@/app/inventory/InventorySupplyPicker";
      import SupplyCatalog from "@/components/inventory/SupplyCatalog";
      import { ToastProvider } from "@/components/ui/toast";
      const supplies = [
        { id: "flour", name: "Flour", unit: "kg", stockUnit: '["kg","GRAM","1000"]', step: "0.000000001", stockQty: "3", stockQtyLabel: "3 kg", status: "OK", hasUnitMapping: true },
        { id: "water", name: "Water", unit: "bottle", stockUnit: '["bottle","PIECE","1"]', step: "0.000001", stockQty: "10", stockQtyLabel: "10 bottle", status: "OK", hasUnitMapping: true },
        { id: "tea", name: "Tea", unit: "kg", stockUnit: '["kg","GRAM","1000"]', step: "0.000000001", stockQty: "0.5", stockQtyLabel: "500 g", status: "LOW", hasUnitMapping: true },
        { id: "empty", name: "Empty", unit: "piece", stockUnit: "empty", step: "0.000001", stockQty: "0", stockQtyLabel: "0 piece", status: "OUT", hasUnitMapping: true },
        { id: "unmapped", name: "Unmapped", unit: "pack", stockUnit: "unmapped", step: "0.000001", stockQty: "5", stockQtyLabel: "5 pack", status: "OK", hasUnitMapping: false },
      ];
      window.inventoryFixture = { calls: [], mode: "success", delay: 0 };
      const fixture = window.inventoryFixture;
      async function takeSupplies(data) {
        fixture.calls.push({ items: JSON.parse(data.get("items")), note: data.get("note"), movementDate: data.get("movementDate") });
        await new Promise((resolve) => setTimeout(resolve, fixture.delay));
        if (fixture.mode === "throw") throw new Error("connection lost");
        if (fixture.mode === "error") return { ok: false, supplyId: "water", field: "quantity", error: "Only 1 bottle is currently in stock." };
        return { ok: true, email: "none" };
      }
      function App() {
        const [current, setCurrent] = useState(supplies);
        const [selectedId, setSelectedId] = useState(null);
        fixture.setSupplies = setCurrent;
        const params = new URLSearchParams(location.search);
        return <ToastProvider><main className="mx-auto max-w-7xl p-3 pb-28">
          {params.has("admin") ? <SupplyCatalog supplies={current} selectedId={selectedId} onSelect={(supply) => setSelectedId(supply.id)} />
          : <InventorySupplyPicker movementDate="2026-01-02" supplies={current} canTake={!params.has("readonly")} takeSupplies={takeSupplies} />}
        </main></ToastProvider>;
      }
      createRoot(document.getElementById("root")).render(<App />);
    `,
    loader: "tsx",
    resolveDir: process.cwd(),
  },
  bundle: true,
  jsx: "automatic",
  outfile: join(output, "client.js"),
  define: { "process.env.NODE_ENV": '"development"', "process.env": "{}" },
  plugins: [
    {
      name: "fixture-fonts",
      setup(plugin) {
        plugin.onResolve({ filter: /customer-order-styles$/ }, () => ({
          path: "fonts",
          namespace: "fixture-fonts",
        }));
        plugin.onLoad({ filter: /.*/, namespace: "fixture-fonts" }, () => ({
          contents:
            'export const displayFont = "Georgia, serif"; export const bodyFont = "Arial, sans-serif";',
        }));
      },
    },
  ],
});
const css = await postcss([tailwindcss()]).process(readFileSync("src/app/globals.css", "utf8"), {
  from: "src/app/globals.css",
});
writeFileSync(join(output, "styles.css"), css.css);
const server = createServer((request, response) => {
  const pathname = new URL(request.url, "http://localhost").pathname;
  if (pathname === "/client.js" || pathname === "/styles.css") {
    response.setHeader("Content-Type", pathname.endsWith(".js") ? "text/javascript" : "text/css");
    response.end(readFileSync(join(output, pathname.slice(1))));
    return;
  }
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.end(
    '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/styles.css"></head><body><div id="root"></div><script src="/client.js"></script></body></html>',
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const errors = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
    console.error("Browser error:", error.message);
  });
  const select = (name) => page.getByRole("button", { name: new RegExp(`^Select ${name} \\(`) });
  const quantity = (name) =>
    page.getByRole("spinbutton", { name: new RegExp(`^${name} quantity`) });
  const submit = () => page.getByRole("button", { name: /^Take out/ });
  await page.goto(base);
  await select("Flour").focus();
  await page.keyboard.press("Enter");
  await select("Water").click();
  await quantity("Flour").fill("0.5");
  await quantity("Water").fill("2");
  await page.getByLabel(/Note for all items/).fill("Morning service");
  assert.equal(await select("Flour").getAttribute("aria-pressed"), "true");
  assert.equal(await select("Water").getAttribute("aria-pressed"), "true");
  assert.equal(await select("Empty").isDisabled(), true);
  assert.equal(await select("Unmapped").isDisabled(), true);
  await page.getByRole("button", { name: "Low stock", exact: true }).click();
  assert.equal(await quantity("Flour").inputValue(), "0.5");
  assert.equal(await quantity("Water").inputValue(), "2");
  await page.getByRole("button", { name: "All supplies", exact: true }).click();
  await page.getByRole("searchbox").fill("Water");
  assert.equal(await select("Flour").count(), 0);
  assert.equal(await quantity("Flour").inputValue(), "0.5");
  await page.getByRole("searchbox").fill("");
  await page.screenshot({
    path: join(output, "desktop.png"),
    fullPage: true,
    animations: "disabled",
  });
  await quantity("Flour").fill("4");
  await submit().click();
  assert.equal(
    await page.getByText("Enter a quantity within the available stock.").isVisible(),
    true,
  );
  assert.equal(await page.evaluate(() => window.inventoryFixture.calls.length), 0);
  await quantity("Flour").fill("0.5");
  await page.evaluate(() => {
    window.inventoryFixture.mode = "error";
  });
  await submit().click();
  await page.getByText("Only 1 bottle is currently in stock.").waitFor();
  assert.equal(await quantity("Flour").inputValue(), "0.5");
  assert.equal(await page.getByLabel(/Note for all items/).inputValue(), "Morning service");
  await quantity("Water").fill("1");
  await page.evaluate(() => {
    window.inventoryFixture.mode = "success";
    window.inventoryFixture.delay = 1200;
  });
  await submit().evaluate((button) => {
    button.click();
    button.click();
  });
  await page.waitForFunction(() => window.inventoryFixture.calls.length === 2);
  assert.equal(await quantity("Flour").isDisabled(), true);
  assert.equal(await select("Tea").isDisabled(), true);
  await page.getByRole("heading", { name: "Supply selection (0)", exact: true }).waitFor();
  const calls = await page.evaluate(() => window.inventoryFixture.calls);
  assert.equal(calls.length, 2, "double click must not repeat the request");
  assert.deepEqual(calls[1], {
    items: [
      { supplyId: "flour", stockUnit: '["kg","GRAM","1000"]', quantity: "0.5" },
      { supplyId: "water", stockUnit: '["bottle","PIECE","1"]', quantity: "1" },
    ],
    note: "Morning service",
    movementDate: "2026-01-02",
  });
  await select("Tea").click();
  assert.equal(
    await quantity("Tea").inputValue(),
    "",
    "fractional stock keeps the existing blank quantity default",
  );
  assert.equal(await page.getByLabel(/Note for all items/).inputValue(), "");
  await select("Tea").focus();
  await page.keyboard.press("Space");
  assert.equal(await quantity("Tea").count(), 0);
  console.log(
    "Passed desktop selection, filtering, validation, shared payload, keyboard and duplicate-submit checks",
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base);
  await select("Flour").click();
  await select("Water").click();
  const reviewButton = page.getByRole("button", { name: "Review selection (2)", exact: true });
  await reviewButton.click();
  await quantity("Flour").fill("0.75");
  await quantity("Water").fill("3");
  await page.getByLabel(/Note for all items/).fill("Mobile service");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await reviewButton.click();
  assert.equal(await quantity("Flour").inputValue(), "0.75");
  assert.equal(await page.getByLabel(/Note for all items/).inputValue(), "Mobile service");
  await page.screenshot({ path: join(output, "mobile.png"), animations: "disabled" });
  await page.setViewportSize({ width: 320, height: 844 });
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    "mobile review must not overflow",
  );
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 1000 });
  assert.equal(await quantity("Flour").inputValue(), "0.75");
  assert.equal(await quantity("Water").inputValue(), "3");
  await page.setViewportSize({ width: 390, height: 844 });
  await reviewButton.click();
  await page.evaluate(() => {
    window.inventoryFixture.mode = "throw";
  });
  await submit().click();
  await page
    .getByText("Could not confirm the withdrawal. Check Recent Taken before trying again.")
    .waitFor();
  assert.equal(await quantity("Flour").inputValue(), "0.75");
  assert.equal(await page.getByLabel(/Note for all items/).inputValue(), "Mobile service");
  await page.getByRole("button", { name: "Remove Water", exact: true }).click();
  assert.equal(await quantity("Water").count(), 0);
  await page.evaluate(() => {
    window.inventoryFixture.mode = "success";
  });
  await submit().click();
  await page.getByRole("button", { name: "Review selection (0)", exact: true }).waitFor();
  console.log(
    "Passed mobile review, responsive state, removal, unknown-response retention and successful reset checks",
  );

  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto(base);
  await select("Flour").click();
  await select("Water").click();
  await page.evaluate(() =>
    window.inventoryFixture.setSupplies((items) =>
      items
        .filter((item) => item.id !== "water")
        .map((item) => (item.id === "flour" ? { ...item, stockUnit: "changed" } : item)),
    ),
  );
  await page.getByText("The stock unit changed. Remove and select this supply again.").waitFor();
  assert.equal(
    await page.getByText("This supply is no longer available. Remove it to continue.").isVisible(),
    true,
  );
  assert.equal(await submit().isDisabled(), true);
  await page.goto(base + "?readonly");
  assert.equal(await page.getByRole("button", { name: /^Select / }).count(), 0);
  assert.equal(await page.getByRole("complementary", { name: "Supply selection" }).count(), 0);
  await page.goto(base + "?admin");
  await select("Flour").click();
  await select("Water").click();
  assert.equal(await select("Flour").getAttribute("aria-pressed"), "false");
  assert.equal(await select("Water").getAttribute("aria-pressed"), "true");
  assert.deepEqual(errors, [], "No browser runtime errors");
  console.log(
    "Passed stale selection, read-only permissions and admin single-selection compatibility checks",
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
