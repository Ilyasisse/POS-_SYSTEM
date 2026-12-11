import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFile } from "node:fs/promises";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import "tsx";

const context = new AsyncLocalStorage();
const db = new PGlite();
globalThis.__schedulerLeaseRegression = {
  getCafeteria: async () => ({ id: context.getStore() }),
  prisma: {
    $queryRaw: async (query) => (await db.query(query.text, query.values)).rows,
    schedulerLease: {
      deleteMany: async ({ where }) =>
        db.query('DELETE FROM "SchedulerLease" WHERE "key" = $1 AND "ownerToken" = $2', [
          where.key,
          where.ownerToken,
        ]),
    },
  },
};
const sources = {
  "mock:scheduler-context":
    "exports.getCafeteria = globalThis.__schedulerLeaseRegression.getCafeteria;",
  "mock:scheduler-prisma": "exports.prisma = globalThis.__schedulerLeaseRegression.prisma;",
  "mock:scheduler-service": "exports.processScheduledSupplierOrders = async () => ({});",
  "mock:scheduler-whatsapp": "exports.isWhatsAppEnabled = () => false;",
};
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const mocks = {
      "@/lib/cafeteria/context": "mock:scheduler-context",
      "@/lib/prisma": "mock:scheduler-prisma",
      "./service": "mock:scheduler-service",
      "./whatsapp": "mock:scheduler-whatsapp",
    };
    if (Object.hasOwn(mocks, specifier)) return { url: mocks[specifier], shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (Object.hasOwn(sources, url))
      return { format: "commonjs", source: sources[url], shortCircuit: true };
    return nextLoad(url, context);
  },
});
const require = createRequire(import.meta.url);
const schedulerModule = require("../../src/lib/supplier-orders/scheduler-execution.ts");
const execute =
  schedulerModule.executeExclusiveSupplierOrderSchedulerOperation ??
  schedulerModule.default?.executeExclusiveSupplierOrderSchedulerOperation;
assert.equal(typeof execute, "function", "Scheduler module must export the exclusive operation");
const run = (id, work) => context.run(id, () => execute(work));

test("scheduler SQL supplies ownership and preserves cafeteria-scoped lease exclusion", async () => {
  try {
    await db.exec(
      await readFile(
        new URL(
          "../../prisma/migrations/20260817_supplier_order_scheduler_lease/migration.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    // Match the deployed tenant schema without a connection/session tenant default.
    await db.exec(`ALTER TABLE "SchedulerLease" ADD COLUMN "cafeteriaId" TEXT NOT NULL`);
    let unblock;
    const gate = new Promise((resolve) => {
      unblock = resolve;
    });
    let started;
    const ready = new Promise((resolve) => {
      started = resolve;
    });
    const first = run("cafe-a", async () => {
      started();
      await gate;
      return "first";
    });
    try {
      await Promise.race([ready, first]);
      assert.deepEqual((await db.query('SELECT "key", "cafeteriaId" FROM "SchedulerLease"')).rows, [
        { key: "cafe-a:supplier-order-scheduler", cafeteriaId: "cafe-a" },
      ]);
      assert.deepEqual(await run("cafe-a", () => assert.fail("overlapping processor ran")), {
        alreadyRunning: true,
      });
      assert.deepEqual(await run("cafe-b", async () => "independent"), {
        alreadyRunning: false,
        result: "independent",
      });
    } finally {
      unblock();
      await first;
    }
    assert.deepEqual((await db.query('SELECT * FROM "SchedulerLease"')).rows, []);

    await db.query(
      `INSERT INTO "SchedulerLease" ("key", "cafeteriaId", "ownerToken", "expiresAt", "updatedAt")
      VALUES ($1, $2, 'expired', CURRENT_TIMESTAMP - INTERVAL '1 second', CURRENT_TIMESTAMP)`,
      ["cafe-a:supplier-order-scheduler", "cafe-a"],
    );
    assert.deepEqual(await run("cafe-a", async () => "reclaimed"), {
      alreadyRunning: false,
      result: "reclaimed",
    });
    await assert.rejects(
      run("cafe-a", async () => {
        throw new Error("processor failed");
      }),
      /processor failed/,
    );
    assert.deepEqual((await db.query('SELECT * FROM "SchedulerLease"')).rows, []);
  } finally {
    hooks.deregister();
    delete globalThis.__schedulerLeaseRegression;
    await db.close();
  }
});
