import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import test from "node:test";
import vm from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import { Prisma } from "@prisma/client";
import ts from "typescript";

function load(path, dependencies) {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  vm.runInNewContext(outputText, {
    exports,
    process: { env: { CRON_SECRET: "local-test-only" } },
    require(name) {
      assert.ok(
        Object.hasOwn(dependencies, name),
        "Unexpected dependency: " + name,
      );
      return dependencies[name];
    },
  });
  return exports;
}

async function fixture(t, { tenantSchema = true } = {}) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE "SchedulerLease" (
      "key" text PRIMARY KEY, "ownerToken" text NOT NULL,
      "expiresAt" timestamp NOT NULL, "createdAt" timestamp NOT NULL,
      "updatedAt" timestamp NOT NULL
    );
    CREATE TABLE "SupplierOrderSchedule" (id text PRIMARY KEY);
    CREATE TABLE "SupplierOrderRun" (id text PRIMARY KEY);
  `);
  if (tenantSchema) {
    await db.exec(`
      CREATE ROLE pos_cafeteria_runtime NOLOGIN NOBYPASSRLS;
      CREATE TABLE "Cafeteria" (id text PRIMARY KEY, "isActive" boolean NOT NULL);
      INSERT INTO "Cafeteria" VALUES ('active-cafe', true), ('other-cafe', false);
      GRANT USAGE ON SCHEMA public TO pos_cafeteria_runtime;
    `);
    for (const table of [
      "SchedulerLease",
      "SupplierOrderSchedule",
      "SupplierOrderRun",
    ]) {
      const quotedTable = '"' + table + '"';
      await db.exec(
        "ALTER TABLE " +
          quotedTable +
          ' ADD COLUMN "cafeteriaId" text NOT NULL ' +
          "DEFAULT current_setting('app.cafeteria_id', true) REFERENCES \"Cafeteria\"(id); " +
          "ALTER TABLE " +
          quotedTable +
          " ENABLE ROW LEVEL SECURITY; " +
          "GRANT SELECT, INSERT, UPDATE, DELETE ON " +
          quotedTable +
          " TO pos_cafeteria_runtime; " +
          "CREATE POLICY cafeteria_scope ON " +
          quotedTable +
          " TO pos_cafeteria_runtime " +
          "USING (\"cafeteriaId\" = current_setting('app.cafeteria_id', true));",
      );
    }
    await db.exec(`
      INSERT INTO "SupplierOrderSchedule" VALUES ('hidden-schedule', 'other-cafe');
      INSERT INTO "SupplierOrderRun" VALUES ('hidden-run', 'other-cafe');
    `);
  }

  const scopedReads = [];
  const adapter = (connection) => {
    const runRaw = (query, ...parameters) => {
      const statement = Array.isArray(query)
        ? Prisma.sql(query, ...parameters)
        : query;
      return connection.query(statement.text, statement.values);
    };
    const findMany = (table) => async () => {
      const {
        rows: [scope],
      } = await connection.query(
        "SELECT current_user AS role, nullif(current_setting('app.cafeteria_id', true), '') AS cafeteria",
      );
      scopedReads.push(scope);
      const { rows } = await connection.query('SELECT id FROM "' + table + '"');
      assert.equal(
        rows.length,
        0,
        "the scheduler should not load another cafeteria's rows",
      );
      return rows;
    };
    return {
      $queryRaw: async (...args) => (await runRaw(...args)).rows,
      $executeRaw: async (...args) => (await runRaw(...args)).affectedRows,
      schedulerLease: {
        deleteMany: ({ where }) =>
          connection.query(
            'DELETE FROM "SchedulerLease" WHERE "key" = $1 AND "ownerToken" = $2',
            [where.key, where.ownerToken],
          ),
      },
      supplierOrderSchedule: { findMany: findMany("SupplierOrderSchedule") },
      supplierOrderRun: { findMany: findMany("SupplierOrderRun") },
    };
  };
  const prisma = {
    ...adapter(db),
    $transaction: (operation) =>
      db.transaction((connection) => operation(adapter(connection))),
  };

  const rejectSend = () =>
    assert.fail("This fixture must not send supplier messages");
  const whatsapp = {
    isWhatsAppEnabled: () => true,
    sendEmployeeOrderLink: rejectSend,
    sendSupplierPurchaseOrder: rejectSend,
  };
  const root = "src/lib/supplier-orders/";
  const scheduler = load(root + "scheduler-execution.ts", {
    "@prisma/client": { Prisma },
    "./scheduler-database": load(root + "scheduler-database.ts", {
      "@/lib/prisma": { prisma },
    }),
    "./scheduler-lease": load(root + "scheduler-lease.ts", {
      "node:crypto": { randomUUID },
    }),
    "./service": load(root + "service.ts", {
      "node:crypto": { randomUUID },
      "@prisma/client": { Prisma },
      "@/lib/suppliers/purchase-orders": {},
      "./pdf-access": {},
      "./purchase-order-pdf": {},
      "./purchase-order-pdf-snapshot": {},
      "./scheduling": {},
      "./whatsapp": whatsapp,
    }),
    "./whatsapp": whatsapp,
  });
  const { GET } = load("src/app/api/cron/supplier-order-schedules/route.ts", {
    "next/server": {
      NextResponse: { json: (body, init) => Response.json(body, init) },
    },
    "@/lib/supplier-orders/scheduler-execution": scheduler,
  });
  return { db, GET, scopedReads, ...scheduler };
}

const request = new Request(
  "http://localhost/api/cron/supplier-order-schedules",
  {
    headers: { Authorization: "Bearer local-test-only" },
  },
);

test("the cron acquires and releases its lease and runs every stage under RLS", async (t) => {
  const { db, GET, scopedReads } = await fixture(t);
  await assert.rejects(
    db.exec(
      "INSERT INTO \"SchedulerLease\" VALUES ('unscoped', 'owner', now(), now(), now())",
    ),
    { code: "23502" },
  );

  const response = await GET(request);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.ok, true);
  assert.equal(result.alreadyRunning, false);
  assert.equal(result.runsCreated, 0);
  assert.deepEqual(
    scopedReads,
    Array(4).fill({
      role: "pos_cafeteria_runtime",
      cafeteria: "active-cafe",
    }),
  );
  assert.deepEqual(
    (await db.query('SELECT "key" FROM "SchedulerLease"')).rows,
    [],
  );
  assert.deepEqual(
    (
      await db.query(
        "SELECT nullif(current_setting('app.cafeteria_id', true), '') AS cafeteria",
      )
    ).rows,
    [{ cafeteria: null }],
  );
});

test("the shared lease excludes overlap and releases after failure", async (t) => {
  const { db, executeExclusiveSupplierOrderSchedulerOperation: run } =
    await fixture(t);
  await assert.rejects(
    run(async (withDatabase) => {
      assert.deepEqual(
        (await db.query('SELECT "key", "cafeteriaId" FROM "SchedulerLease"'))
          .rows,
        [
          {
            key: "active-cafe:supplier-order-scheduler",
            cafeteriaId: "active-cafe",
          },
        ],
      );
      const overlapping = await run(() =>
        assert.fail("An overlapping operation acquired the lease"),
      );
      assert.equal(overlapping.alreadyRunning, true);
      await withDatabase(
        (tx) => tx.$executeRaw`
      INSERT INTO "SupplierOrderRun" (id) VALUES ('new-run')
    `,
      );
      throw new Error("test failure after a scoped write");
    }),
    /test failure after a scoped write/,
  );

  assert.deepEqual(
    (await db.query('SELECT "key" FROM "SchedulerLease"')).rows,
    [],
  );
  assert.deepEqual(
    (
      await db.query(
        'SELECT "cafeteriaId" FROM "SupplierOrderRun" WHERE id = \'new-run\'',
      )
    ).rows,
    [{ cafeteriaId: "active-cafe" }],
  );
});

test("the legacy schema keeps its existing lease key and cron behavior", async (t) => {
  const {
    db,
    GET,
    executeExclusiveSupplierOrderSchedulerOperation: run,
  } = await fixture(t, { tenantSchema: false });
  await run(async () => {
    assert.deepEqual(
      (await db.query('SELECT "key" FROM "SchedulerLease"')).rows,
      [{ key: "supplier-order-scheduler" }],
    );
  });
  assert.equal((await GET(request)).status, 200);
});

test("the single-cafeteria scheduler fails closed if the owner is ambiguous", async (t) => {
  const { db, executeExclusiveSupplierOrderSchedulerOperation: run } =
    await fixture(t);
  await db.exec('UPDATE "Cafeteria" SET "isActive" = true');
  await assert.rejects(
    run(() => assert.fail("The scheduler ran without a unique cafeteria")),
    /requires exactly one active cafeteria/,
  );
  assert.deepEqual(
    (await db.query('SELECT "key" FROM "SchedulerLease"')).rows,
    [],
  );
});
