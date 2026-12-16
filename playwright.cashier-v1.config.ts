import { defineConfig } from "@playwright/test";

const connectionString = process.env.CASHIER_V1_TEST_DATABASE_URL;
if (!connectionString)
  throw new Error(
    "Set CASHIER_V1_TEST_DATABASE_URL to the isolated local cashier_v1 test database.",
  );
if (!URL.canParse(connectionString)) throw new Error("Invalid local test database URL.");
const database = new URL(connectionString);
if (
  !["127.0.0.1", "localhost"].includes(database.hostname) ||
  !database.pathname.startsWith("/cashier_v1")
)
  throw new Error("Browser fixtures require an isolated loopback cashier_v1 database.");

export default defineConfig({
  testDir: "./tests/browser/cashier-v1",
  testMatch: "*.spec.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 120000,
  expect: { timeout: 30000 },
  reporter: [["list"]],
  outputDir: ".next/cashier-v1-browser-results",
  use: {
    baseURL: "http://127.0.0.1:3107",
    browserName: "chromium",
    actionTimeout: 30000,
    viewport: { width: 1366, height: 900 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "node --import tsx tests/browser/cashier-v1/fixture-auth.ts",
      url: "http://127.0.0.1:43107/health",
      timeout: 30000,
      reuseExistingServer: false,
    },
    {
      command: "npm run dev -- --hostname 127.0.0.1 --port 3107",
      url: "http://127.0.0.1:3107/staff-login",
      timeout: 180000,
      reuseExistingServer: false,
      env: {
        DATABASE_URL: connectionString,
        DIRECT_URL: connectionString,
        NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:43107",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "isolated-browser-fixture",
        NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: "phc_local_browser_fixture",
        NEXT_PUBLIC_POSTHOG_HOST: "http://127.0.0.1:43107",
      },
    },
  ],
});
