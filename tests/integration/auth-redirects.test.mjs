import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(file, dependencies = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, {
    exports,
    URL,
    console,
    require(name) {
      assert.ok(name in dependencies, "Unexpected dependency " + name);
      return dependencies[name];
    },
  });
  return exports;
}
const paths = load("src/lib/auth/customer-return-path.ts");
function fixture(file, { role = "CUSTOMER", exchangeError = null } = {}) {
  let options;
  const auth = {
    exchangeCodeForSession: async () => ({ error: exchangeError }),
    getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }),
    signOut: async () => {},
    signInWithOAuth: async (input) => {
      options = input;
      return { data: { url: "https://accounts.google.com/authorize" }, error: null };
    },
  };
  const route = load(file, {
    "next/server": require("next/server"),
    "@/lib/auth/customer-return-path": paths,
    "@/lib/supabase/server": { createClient: async () => ({ auth }) },
    "@/lib/auth/app-user": { findAppUser: async () => ({ role, isActive: true }) },
    "@/lib/auth/sync-google-customer": { syncGoogleCustomer: async () => {} },
  });
  const request = (query) =>
    new Request("https://cafe.example/auth/callback?" + query, {
      headers: { "x-forwarded-host": "attacker.example", "x-forwarded-proto": "http" },
    });
  return { route, request, options: () => options };
}

test("Google OAuth callback uses the request origin and the allowed customer destination", async () => {
  const f = fixture("src/app/auth/callback/route.ts");
  const response = await f.route.GET(f.request("code=valid&next=%2Fcustomer%2Forders"));
  assert.equal(response.headers.get("location"), "https://cafe.example/customer/orders");
});
test("untrusted OAuth destinations cannot send a customer to staff routes or another origin", async () => {
  const f = fixture("src/app/auth/callback/route.ts");
  for (const destination of [
    "/admin",
    "//attacker.example",
    "https://attacker.example",
    "/customer/../admin",
  ]) {
    const response = await f.route.GET(
      f.request("code=valid&next=" + encodeURIComponent(destination)),
    );
    assert.equal(response.headers.get("location"), "https://cafe.example/menu");
  }
});
test("staff OAuth sessions retain their role routing", async () => {
  const f = fixture("src/app/auth/callback/route.ts", { role: "ADMIN" });
  const response = await f.route.GET(f.request("code=valid&next=%2Fcustomer"));
  assert.equal(response.headers.get("location"), "https://cafe.example/auth/redirect");
});
test("failed OAuth exchange retains the allowed return path on the local login page", async () => {
  const f = fixture("src/app/auth/callback/route.ts", { exchangeError: new Error("expired") });
  const response = await f.route.GET(f.request("code=invalid&next=%2Fcustomer"));
  const destination = new URL(response.headers.get("location"));
  assert.equal(destination.origin, "https://cafe.example");
  assert.equal(destination.pathname, "/login");
  assert.equal(destination.searchParams.get("next"), "/customer");
  assert.equal(destination.searchParams.get("error"), "google-signin-failed");
});
test("starting Google sign-in builds its callback on the request origin", async () => {
  const f = fixture("src/app/auth/google/start/route.ts");
  await f.route.GET(f.request("next=%2Fcustomer%2Forders"));
  assert.equal(
    f.options().options.redirectTo,
    "https://cafe.example/auth/callback?next=%2Fcustomer%2Forders",
  );
});
