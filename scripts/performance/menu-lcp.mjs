// Run from the task worktree with no other build/edit process running.
// Temporarily installs an SSR fixture, builds old/new boundary structures, restores
// every source file in finally, then builds the real application. No database access.
// npm install --prefix /tmp/menu-lcp-tools playwright-core @sparticuz/chromium
// MENU_LCP_TOOL_DIR=/tmp/menu-lcp-tools node scripts/performance/menu-lcp.mjs
import fs from "node:fs";
import path from "node:path";
import cp from "node:child_process";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const toolDir = process.env.MENU_LCP_TOOL_DIR;
if (!toolDir) throw Error("Set MENU_LCP_TOOL_DIR to the browser tools install directory.");
const resolveTool = createRequire(path.resolve(toolDir, "package.json")).resolve;
const { default: playwright } = await import(
  pathToFileURL(resolveTool("playwright-core")).href
);
const { chromium } = playwright;
const baselineCommit = "10415a1b01df0089d36cda1ab8cfee6b7a7f32ae";
const outputDir = path.resolve(".next-lcp-results");
fs.mkdirSync(outputDir, { recursive: true });
const files = [
  "src/app/menu/page.tsx",
  "src/app/menu/layout.tsx",
  "src/app/menu/loading.tsx",
  "src/app/menu/_components/MenuRouteWrapper.tsx",
];
const saved = new Map(files.map((f) => [f, fs.readFileSync(f)]));
const fixture = {
  cafeName: "Test cafe",
  heroImage: "/menu-hero-bg.webp",
  categories: [
    {
      id: "test",
      name: "Coffee",
      slug: "coffee",
      products: [
        {
          id: "coffee",
          name: "Fresh Coffee",
          description: "Test product",
          price: 2,
          categoryName: "Coffee",
          categorySlug: "coffee",
          imageUrl: null,
          isPopular: false,
          bestSellerScore: 0,
        },
      ],
    },
  ],
  products: [],
  featuredItems: [],
  hasLiveData: true,
};
const fixtureSource = `import { headers } from "next/headers";
import MenuShowcase from "@/components/menu/MenuShowcase";
export default async function MenuRouteWrapper() {
  const delay = Number((await headers()).get("x-menu-test-delay") || 0);
  await new Promise(resolve => setTimeout(resolve, Math.min(delay, 5000)));
  return <MenuShowcase data={${JSON.stringify(fixture)}} />;
}\n`;
const env = {
  ...process.env,
  DATABASE_URL: "postgresql://test:test@127.0.0.1:9/test?connect_timeout=1",
  NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-placeholder",
};
function build(name) {
  console.log("Building " + name);
  const log = fs.openSync(path.join(outputDir, name + "-build.log"), "w");
  const r = cp.spawnSync("npm", ["run", "build"], { env, stdio: ["ignore", log, log] });
  fs.closeSync(log);
  if (r.status !== 0) throw Error("Build failed: " + name + "; inspect build log");
}
async function startServer() {
  const child = cp.spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3031"],
    { env: { ...env, DATABASE_URL: "" } },
  );
  child.stderr.on("data", (d) => process.stderr.write(d));
  await new Promise((resolve, reject) => {
    child.stdout.on("data", (d) => {
      if (d.toString().includes("Ready")) resolve();
    });
    child.on("exit", (n) => reject(Error("Next exited " + n)));
    child.on("error", reject);
  });
  return child;
}
async function stopServer(child) {
  if (child.exitCode !== null) return;
  await new Promise((resolve) => {
    child.once("exit", resolve);
    child.kill();
  });
}
(async () => {
  const sp = (
    await import(
      pathToFileURL(path.join(toolDir, "node_modules/@sparticuz/chromium/build/index.js")).href
    )
  ).default;
  const browser = await chromium.launch({
    executablePath: await sp.executablePath(),
    args: sp.args,
    headless: true,
  });
  const results = [];
  try {
    for (const variant of ["before", "after"]) {
      for (const [file, data] of saved) fs.writeFileSync(file, data);
      if (variant === "before") {
        fs.unlinkSync(files[1]);
        for (const file of [files[0], files[2]])
          fs.writeFileSync(file, cp.execFileSync("git", ["show", baselineCommit + ":" + file]));
      }
      fs.writeFileSync(files[3], fixtureSource);
      build(variant);
      const server = await startServer();
      try {
        // Warm process/optimizer, then give each measured run a new browser cache.
        const warm = await browser.newPage();
        await warm.goto("http://127.0.0.1:3031/menu");
        await warm.close();
        for (const delay of [0, 3000]) {
          for (let run = 1; run <= 3; run++) {
            const context = await browser.newContext({
              viewport: { width: 390, height: 844 },
              deviceScaleFactor: 3,
              isMobile: true,
              extraHTTPHeaders: { "x-menu-test-delay": String(delay) },
            });
            const page = await context.newPage();
            const session = await context.newCDPSession(page);
            await session.send("Network.enable");
            await session.send("Network.setCacheDisabled", { cacheDisabled: true });
            await session.send("Network.emulateNetworkConditions", {
              offline: false,
              latency: 150,
              downloadThroughput: (1600 * 1024) / 8,
              uploadThroughput: (750 * 1024) / 8,
            });
            await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
            await page.addInitScript(() => {
              window.lcps = [];
              new PerformanceObserver((list) =>
                window.lcps.push(
                  ...list
                    .getEntries()
                    .map((e) => ({ value: e.startTime, url: e.url, tag: e.element?.tagName })),
                ),
              ).observe({ type: "largest-contentful-paint", buffered: true });
            });
            await page.goto("http://127.0.0.1:3031/menu", { waitUntil: "load" });
            await page.getByRole("heading", { name: "Fresh Coffee", exact: true }).waitFor();
            await page.waitForTimeout(1000);
            const data = await page.evaluate(() => ({
              lcp: window.lcps.at(-1),
              navigation: performance.getEntriesByType("navigation")[0].toJSON(),
              resources: performance.getEntriesByType("resource").map((e) => e.toJSON()),
            }));
            const result = {
              variant,
              delay,
              run,
              lcp: data.lcp?.value,
              element: data.lcp?.tag,
              ttfb: data.navigation.responseStart,
              responseEnd: data.navigation.responseEnd,
            };
            results.push(result);
            console.log(JSON.stringify(result));
            fs.writeFileSync(
              path.join(outputDir, `${variant}-${delay}-${run}.json`),
              JSON.stringify(data, null, 2),
            );
            await context.close();
          }
        }
        const nojs = await browser.newContext({ javaScriptEnabled: false });
        const page = await nojs.newPage();
        const response = await page.goto("http://127.0.0.1:3031/menu");
        const visible = await page
          .getByRole("heading", { name: "Our Menu", exact: true })
          .isVisible();
        assert.equal(visible, variant === "after", "Hero hidden-boundary regression");
        assert((await response.text()).includes("Fresh Coffee"), "Products must be in server HTML");
        await nojs.close();
        if (variant === "after") {
          // Check while the server is STILL streaming, not only after load finishes.
          const context = await browser.newContext({
            extraHTTPHeaders: { "x-menu-test-delay": "3000" },
          });
          const page = await context.newPage();
          await page.goto("http://127.0.0.1:3031/menu", { waitUntil: "commit" });
          await page
            .getByRole("heading", { name: "Our Menu", exact: true })
            .waitFor({ timeout: 2000 });
          assert.equal(
            await page.getByRole("heading", { name: "Fresh Coffee", exact: true }).count(),
            0,
          );
          await page.getByRole("heading", { name: "Fresh Coffee", exact: true }).waitFor();
          await context.close();
        }
      } finally {
        await stopServer(server);
      }
    }
  } finally {
    for (const [file, data] of saved) fs.writeFileSync(file, data);
    await browser.close();
  }
  fs.writeFileSync(path.join(outputDir, "results.json"), JSON.stringify(results, null, 2));
  build("real-application");
  console.log(
    "PASS: hero visible during slow SSR; products remain in server HTML; sources restored; real production build passed.",
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
