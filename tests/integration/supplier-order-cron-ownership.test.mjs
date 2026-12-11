import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import "tsx";
import { PGlite } from "@electric-sql/pglite";
import { Prisma } from "@prisma/client";
import { createScopedClient } from "../../src/lib/cafeteria/scoped-client.ts";

const tables = [
  "SupplierOrderRun",
  "SupplierOrderRunRecipient",
  "SupplierPurchaseOrder",
  "SupplierPurchaseOrderItem",
];
const mock = {
  "mock:prisma":
    "exports.prisma = new Proxy({}, {get: (_, k) => globalThis.pr194fixture.client[k]});",
  "mock:database": `exports.database = {
    cafeteria: { findUnique: async ({ where }) => globalThis.pr194fixture.cafes[where.id] ?? null },
    cafeteriaDomain: { findUnique: async ({ where }) => where.hostname === "cafe.example.test"
      ? { cafeteria: globalThis.pr194fixture.cafes["test-cafe"] }
      : null },
  };`,
  "mock:headers":
    "exports.headers = async () => new Headers({host: globalThis.pr194fixture.host});",
  "mock:server-only": "",
  "mock:whatsapp":
    "exports.isWhatsAppEnabled = () => true; exports.readWhatsAppConfig = () => ({}); exports.sendEmployeeOrderLink = async () => {throw new Error('Unexpected test invite')}; exports.sendSupplierPurchaseOrder = async () => {throw new Error('Unexpected test send')};",
  "mock:pdf":
    "exports.generatePurchaseOrderPdf = async () => {throw new Error('Unexpected test PDF')};",
};
const aliases = {
  "@/lib/prisma": "mock:prisma",
  "@/lib/database": "mock:database",
  "next/headers": "mock:headers",
  "server-only": "mock:server-only",
  "./whatsapp": "mock:whatsapp",
  "./purchase-order-pdf": "mock:pdf",
};
const hooks = registerHooks({
  resolve(specifier, ctx, go) {
    return aliases[specifier]
      ? { url: aliases[specifier], shortCircuit: true }
      : go(specifier, ctx);
  },
  load(url, ctx, go) {
    return Object.hasOwn(mock, url)
      ? { format: "commonjs", source: mock[url], shortCircuit: true }
      : go(url, ctx);
  },
});
process.env.SUPPLIER_ORDER_LINK_SECRET = "local-test-key-only-never-used-in-production";
const require = createRequire(import.meta.url);
const mod = require("../../src/lib/supplier-orders/scheduler-execution.ts");
const run = mod.runSupplierOrderScheduler ?? mod.default.runSupplierOrderScheduler;
const route = require("../../src/app/api/cron/supplier-order-schedules/route.ts");
const get = route.GET ?? route.default.GET;
const context = require("../../src/lib/cafeteria/context.ts");
const { getCafeteria, withCafeteria } = context.default ?? context;
process.env.CRON_SECRET = "local-cron-token";
const authorizedRequest = () =>
  new Request(
    "https://hosting.example.test/api/cron/supplier-order-schedules?cafeteriaId=other-cafe",
    {
      headers: { authorization: "Bearer local-cron-token" },
    },
  );
const alreadyDue = new Date("2000-01-01T00:00:00Z");

// Exercise the real cron route, scheduler, and scoped client against PostgreSQL
// defaults and row-level policies. Supply fixture delegates instead of running
// the entire production schema; no external messaging provider is contacted.
async function fixture() {
  const db = new PGlite();
  await db.exec(`CREATE ROLE pos_cafeteria_runtime NOLOGIN;
    CREATE TABLE "SchedulerLease" ("key" text PRIMARY KEY, "ownerToken" text NOT NULL, "cafeteriaId" text NOT NULL DEFAULT current_setting('app.cafeteria_id', true), "expiresAt" timestamp, "createdAt" timestamp, "updatedAt" timestamp);
    ${tables.map((t) => `CREATE TABLE "${t}" ("id" text PRIMARY KEY, "cafeteriaId" text NOT NULL DEFAULT current_setting('app.cafeteria_id', true));`).join("\n")}
    GRANT USAGE ON SCHEMA public TO pos_cafeteria_runtime;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pos_cafeteria_runtime;
    ${["SchedulerLease", ...tables]
      .map(
        (t) => `ALTER TABLE "${t}" ENABLE ROW LEVEL SECURITY;
      CREATE POLICY tenant_only ON "${t}" USING ("cafeteriaId" = current_setting('app.cafeteria_id', true)) WITH CHECK ("cafeteriaId" = current_setting('app.cafeteria_id', true));`,
      )
      .join("\n")}`);
  let due = true,
    runId,
    purchaseOrderId;
  const validRecipients = [
    {
      user: {
        id: "employee",
        fullName: "Fixture User",
        phoneNumber: "+12025550101",
        isActive: true,
      },
    },
  ];
  const schedule = {
    id: "fixture-schedule",
    nextInviteAt: alreadyDue,
    nextSupplierSendAt: alreadyDue,
    supplier: { id: "supplier", name: "Fixture Supplier", phone: "+12025550102", isActive: true },
    recipients: validRecipients,
    _count: { runs: 0 },
    timeZone: "Africa/Nairobi",
    deliveryLeadDays: 1,
    reminderIntervalMinutes: 15,
  };
  function bridge(conn) {
    async function insert(t, id, data) {
      assert.ok(tables.includes(t));
      const has = Object.hasOwn(data, "cafeteriaId");
      await conn.query(
        `INSERT INTO "${t}" ("id"${has ? ', "cafeteriaId"' : ""}) VALUES ($1${has ? ", $2" : ""})`,
        has ? [id, data.cafeteriaId] : [id],
      );
    }
    return {
      async $executeRaw(strings, ...v) {
        return conn.query(
          strings.reduce((a, s, i) => a + (i ? "$" + i : "") + s, ""),
          v,
        );
      },
      async $executeRawUnsafe(sql) {
        return conn.exec(sql);
      },
      async $queryRaw(query) {
        return (await conn.query(query.text, query.values)).rows;
      },
      schedulerLease: {
        async deleteMany({ where }) {
          return conn.query('DELETE FROM "SchedulerLease" WHERE "key"=$1 AND "ownerToken"=$2', [
            where.key,
            where.ownerToken,
          ]);
        },
      },
      supplierOrderSchedule: {
        async findMany() {
          return due ? [schedule] : [];
        },
        async updateMany() {
          return { count: 1 };
        },
      },
      supplierOrderRun: {
        async create({ data }) {
          const id = randomUUID();
          await insert("SupplierOrderRun", id, data);
          for (const rec of data.recipients.create)
            await insert("SupplierOrderRunRecipient", rec.id, rec);
          due = false;
          runId = id;
          return { id };
        },
        async findMany(query) {
          return query.select?.id && runId && !purchaseOrderId ? [{ id: runId }] : [];
        },
        async findFirst() {
          return runId
            ? {
                id: runId,
                schedule: { createdByUserId: "manager", name: "Fixture" },
                recipients: [
                  {
                    invitedAt: alreadyDue,
                    responseItems: [
                      { supplierCatalogItemId: "stock", quantity: new Prisma.Decimal("2") },
                    ],
                  },
                ],
                supplierId: "supplier",
                supplierSendAt: alreadyDue,
                timeZone: "Africa/Nairobi",
                deliveryLeadDays: 1,
              }
            : null;
        },
        async updateMany() {
          return { count: 1 };
        },
        async update({ data }) {
          if (data.purchaseOrderId) purchaseOrderId = data.purchaseOrderId;
          return { id: runId };
        },
      },
      supplierCatalogItem: {
        async findMany() {
          return [
            {
              id: "stock",
              unit: "Bac",
              unitPrice: new Prisma.Decimal("3.00"),
              product: { name: "Fixture product", isActive: true },
            },
          ];
        },
      },
      supplierPurchaseOrder: {
        async create({ data }) {
          const id = randomUUID();
          await insert("SupplierPurchaseOrder", id, data);
          for (const line of data.items.create)
            await insert("SupplierPurchaseOrderItem", randomUUID(), line);
          return { id };
        },
      },
    };
  }
  const base = { ...bridge(db), $transaction: (fn) => db.transaction((tx) => fn(bridge(tx))) };
  return { db, base };
}

function setFixture(base, host, scoped = true) {
  globalThis.pr194fixture = {
    client: scoped ? createScopedClient(base, async () => (await getCafeteria()).id) : base,
    host,
    cafes: {
      "test-cafe": { id: "test-cafe", isActive: true },
      "inactive-cafe": { id: "inactive-cafe", isActive: false },
      "other-cafe": { id: "other-cafe", isActive: true },
    },
  };
}

test("the authorized cron uses a configured cafe on an unmapped hosting alias", async () => {
  const f = await fixture();
  process.env.SUPPLIER_ORDER_CRON_CAFETERIA_ID = " test-cafe ";
  setFixture(f.base, "hosting.example.test");
  try {
    const response = await get(authorizedRequest());
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.ok, true);
    assert.equal(result.alreadyRunning, false);
    assert.equal(result.runsCreated, 1);
    assert.deepEqual(result.finalized, { created: 1, skipped: 0, failed: 0 });
    assert.deepEqual(result.supplierMessages, { sent: 0, failed: 0 });
    for (const t of tables) {
      assert.deepEqual(
        (await f.db.query(`SELECT "cafeteriaId" FROM "${t}"`)).rows,
        [{ cafeteriaId: "test-cafe" }],
        t,
      );
    }
    assert.deepEqual((await f.db.query('SELECT * FROM "SchedulerLease"')).rows, []);
  } finally {
    delete process.env.SUPPLIER_ORDER_CRON_CAFETERIA_ID;
    await f.db.close();
  }
});

test("without a configured ID the mapped hostname still selects the cafe", async () => {
  const f = await fixture();
  setFixture(f.base, "cafe.example.test");
  try {
    const response = await get(authorizedRequest());
    assert.equal(response.status, 200);
    assert.equal((await response.json()).finalized.created, 1);
  } finally {
    await f.db.close();
  }
});

test("unauthorized callers never resolve a cafe or execute the scheduler", async () => {
  delete globalThis.pr194fixture;
  process.env.SUPPLIER_ORDER_CRON_CAFETERIA_ID = "test-cafe";
  try {
    const response = await get(
      new Request("https://hosting.example.test/api/cron/supplier-order-schedules"),
    );
    assert.equal(response.status, 401);
  } finally {
    delete process.env.SUPPLIER_ORDER_CRON_CAFETERIA_ID;
  }
});

test("unknown or inactive configured cafes fail closed instead of using a mapped hostname", async () => {
  const f = await fixture();
  setFixture(f.base, "cafe.example.test");
  const originalError = console.error;
  console.error = () => {};
  try {
    for (const id of ["missing-cafe", "inactive-cafe"]) {
      process.env.SUPPLIER_ORDER_CRON_CAFETERIA_ID = id;
      const response = await get(authorizedRequest());
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: "Cafeteria is unavailable." });
    }
    assert.deepEqual((await f.db.query('SELECT * FROM "SchedulerLease"')).rows, []);
    for (const t of tables) {
      assert.deepEqual((await f.db.query(`SELECT "cafeteriaId" FROM "${t}"`)).rows, [], t);
    }
  } finally {
    console.error = originalError;
    delete process.env.SUPPLIER_ORDER_CRON_CAFETERIA_ID;
    await f.db.close();
  }
});

test("the explicit lease ID by itself does not fix the subsequent run insert", async () => {
  const f = await fixture();
  setFixture(f.base, "hosting.example.test", false);
  try {
    await assert.rejects(
      withCafeteria("test-cafe", run),
      (error) =>
        error.code === "23502" &&
        error.table === "SupplierOrderRun" &&
        error.column === "cafeteriaId",
    );
    assert.deepEqual((await f.db.query('SELECT * FROM "SchedulerLease"')).rows, []);
  } finally {
    await f.db.close();
    hooks.deregister();
  }
});
