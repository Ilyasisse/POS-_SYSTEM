import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { NextRequest, NextResponse } from "next/server.js";
import { canAccessStation, PERMISSIONS } from "../../src/lib/auth/permissions.ts";
import { normalizeKitchenStation } from "../../src/lib/kitchen/kitchen-socket.ts";

const route = new URL(
  "../../src/app/api/kitchen/tickets/[orderId]/station/route.ts",
  import.meta.url,
);
const compiledRoute = ts.transpileModule(readFileSync(route, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;

function loadRoute({ updateError } = {}) {
  const updates = [];
  const analytics = [];
  const deferred = [];
  const reportedErrors = [];
  const modules = {
    "next/server": { NextResponse, after: (callback) => deferred.push(callback) },
    "@/lib/auth/api-authorization": {
      authorizeApi: async () => ({
        ok: true,
        user: { id: "cabitaan-staff", role: "Cabitaan", station: "CABITAAN" },
      }),
    },
    "@/lib/auth/permissions": { canAccessStation, PERMISSIONS },
    "@/lib/kitchen/kitchen-tickets": {
      KitchenTicketMutationError: class extends Error {},
      updateKitchenTicketStation: async (update) => {
        if (updateError) throw updateError;
        updates.push(update);
      },
    },
    "@/lib/kitchen/kitchen-socket": { normalizeKitchenStation },
    "@/lib/posthog-server": {
      getPostHogClient: () => ({
        capture: (event) => analytics.push(event),
        flush: async () => {
          throw new Error("Analytics unavailable");
        },
      }),
    },
  };
  const exports = {};
  vm.runInNewContext(compiledRoute, {
    exports,
    require: (id) => {
      assert.ok(Object.hasOwn(modules, id), `Unexpected import ${id}`);
      return modules[id];
    },
    console: { error: (...args) => reportedErrors.push(args) },
  });
  return { PATCH: exports.PATCH, updates, analytics, deferred, reportedErrors };
}

function finishOrder(PATCH, body = '{"station":"CABITAAN","status":"done"}') {
  return PATCH(
    new NextRequest("http://localhost/api/kitchen/tickets/order-1/station", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body,
    }),
    { params: Promise.resolve({ orderId: "order-1" }) },
  );
}

test("finishing a Cabitaan order succeeds when analytics delivery fails", async () => {
  const { PATCH, updates, analytics, deferred, reportedErrors } = loadRoute();
  const response = await finishOrder(PATCH);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(updates.length, 1);
  assert.equal(updates[0].orderId, "order-1");
  assert.equal(updates[0].station, "CABITAAN");
  assert.equal(updates[0].status, "done");
  assert.equal(updates[0].actorUserId, "cabitaan-staff");
  assert.equal(analytics.length, 0);

  assert.equal(deferred.length, 1);
  await deferred[0]();
  assert.equal(analytics[0].event, "kitchen_ticket_status_updated");
  assert.equal(reportedErrors[0][1].message, "Analytics unavailable");
});

test("malformed station requests return 400 without changing the order", async () => {
  const { PATCH, updates, deferred } = loadRoute();
  const response = await finishOrder(PATCH, "{");
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Invalid request body." });
  assert.equal(updates.length, 0);
  assert.equal(deferred.length, 0);
});

test("station update failures return a server error", async () => {
  const { PATCH, deferred } = loadRoute({ updateError: new Error("Database unavailable") });
  const response = await finishOrder(PATCH);
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "Could not update kitchen ticket." });
  assert.equal(deferred.length, 0);
});
