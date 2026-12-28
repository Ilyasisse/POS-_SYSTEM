import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { Prisma, InventoryAlertStatus } from "@prisma/client";
import { PGlite } from "@electric-sql/pglite";

// Run the real actions and ledger with a small Prisma adapter backed by Postgres.
function load(path, dependencies = {}) {
  const exports = {};
  const js = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(js, {
    exports,
    Date,
    Error,
    process: {
      ...process,
      env: {
        ...process.env,
        RESEND_API_KEY: "test",
        INVENTORY_ALERT_EMAIL_FROM: "test@example.invalid",
        INVENTORY_ALERT_EMAIL_TO: "test@example.invalid",
      },
    },
    console: { error() {}, info() {}, warn() {} },
    require(name) {
      if (name === "server-only") return {};
      if (!(name in dependencies)) throw new Error(`Missing test dependency: ${name}`);
      return dependencies[name];
    },
  });
  return exports;
}
const client = { Prisma, InventoryAlertStatus };
const domain = load("src/lib/inventory/inventory-domain.ts", { "@prisma/client": client });
const units = load("src/lib/inventory/supply-units.ts", {
  "@prisma/client": client,
  "./inventory-domain": domain,
});
const dates = load("src/lib/inventory/movement-date.ts", {
  "@/lib/supplies/supply-purchases": load("src/lib/supplies/supply-purchases.ts", {
    "@prisma/client": client,
  }),
});
const context = load("src/lib/inventory/cafeteria-context.ts");
const status = load("src/lib/inventory/stock-status.ts", { "@prisma/client": client });
const usage = load("src/lib/inventory/supply-movements.ts");
const stockSettingsMigration = readFileSync(
  "prisma/migrations/20261223120000_supply_stock_preferences/migration.sql",
  "utf8",
);
const migration = readFileSync(
  "prisma/migrations/20261118054712_inventory_movement_dates/migration.sql",
  "utf8",
);
const presetMigration = readFileSync(
  "prisma/migrations/20261222120000_add_inventory_withdrawal_presets/migration.sql",
  "utf8",
);
const permissions = load("src/lib/auth/permissions.ts");
const mobile = load("src/app/inventory/mobile-inventory-data.ts", {
  "@prisma/client": client,
  "@/lib/inventory/supply-units": units,
});
const value = (v) =>
  v instanceof Prisma.Decimal ? v.toString() : v instanceof Date ? v.toISOString() : v;

async function fixture({
  omitContext = false,
  failMovement = false,
  failEmail = false,
  actorId = "staff",
  actorRole = "ADMIN",
} = {}) {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE "Staff" (id text PRIMARY KEY, "cafeteriaId" text NOT NULL);
    CREATE TABLE "InventorySupply" (
      id text PRIMARY KEY, name text, unit text, "stockQty" numeric(18,6), "lowStockThreshold" numeric(18,6),
      "isActive" boolean DEFAULT true, "canonicalUnit" text, "quantityCoverage" text, "standardUnitCost" numeric,
      "inventoryAlertStatus" text,
      "cafeteriaId" text NOT NULL DEFAULT current_setting('app.cafeteria_id', true),
      "updatedAt" timestamp DEFAULT now(), UNIQUE (name, unit));
    CREATE TABLE "StockEvent" (
      id text PRIMARY KEY, "supplyId" text, "productId" text, type text, "quantityDelta" numeric,
      "quantityBefore" numeric, "quantityAfter" numeric, "canonicalUnit" text, "standardUnitCostSnapshot" numeric,
      "dataCoverage" text, reason text, "actorUserId" text, "actorCustomerId" text, "approvedByUserId" text,
      "sourceType" text, "sourceId" text, "occurredAt" timestamp DEFAULT now(), "createdAt" timestamp DEFAULT now(),
      "cafeteriaId" text NOT NULL DEFAULT nullif(current_setting('app.cafeteria_id', true), ''),
      CHECK ("quantityAfter" = "quantityBefore" + "quantityDelta"));
    CREATE TABLE "InventoryMovement" (
      id text PRIMARY KEY, "supplyId" text, "itemName" text, "itemType" text, delta numeric,
      "quantityBefore" numeric, "quantityAfter" numeric, "canonicalUnit" text, "dataCoverage" text,
      "standardUnitCostSnapshot" numeric, reason text, note text, "createdAt" timestamp DEFAULT now(),
      "cafeteriaId" text NOT NULL DEFAULT nullif(current_setting('app.cafeteria_id', true), ''));
    CREATE TABLE "InventoryCountSession" (id text PRIMARY KEY, status text);
    CREATE TABLE "InventoryCountLine" (id text PRIMARY KEY, "sessionId" text,
      "productId" text, "supplyId" text, "expectedQuantity" numeric, "physicalQuantity" numeric);
    INSERT INTO "InventoryCountSession" VALUES ('old-count', 'SUBMITTED');
    INSERT INTO "InventoryCountLine" VALUES ('old-line', 'old-count', NULL, 'flour', 3000, 3000);
    CREATE TABLE "AuditLog" (id text PRIMARY KEY, "actorUserId" text, action text, "entityType" text,
      "entityId" text, reason text, "previousValue" jsonb, "newValue" jsonb,
      "cafeteriaId" text NOT NULL DEFAULT nullif(current_setting('app.cafeteria_id', true), ''));
    INSERT INTO "Staff" VALUES ('staff', 'cafe-a'), ('other-staff', 'cafe-b');
    INSERT INTO "InventorySupply" VALUES
      ('flour', 'Flour', 'kg', 3000, 1000, true, 'GRAM', 'COMPLETE', 0.01, 'OK', 'cafe-a', now()),
      ('other', 'Other flour', 'kg', 3000, 1000, true, 'GRAM', 'COMPLETE', 0.01, 'OK', 'cafe-b', now());
    INSERT INTO "InventoryMovement" (id, "cafeteriaId", "createdAt", "quantityBefore", "quantityAfter") VALUES ('legacy', 'cafe-a', '2026-01-01', 2, 1);
  `);
  await db.exec(migration);
  await db.exec(migration); // Backfill must be safe to rerun.
  await db.exec(stockSettingsMigration);
  let seq = 0;
  function adapter(conn) {
    const insert =
      (table) =>
      async ({ data }) => {
        if (failMovement && table === "InventoryMovement")
          throw new Error("forced history failure");
        const row = { id: `row-${++seq}`, ...data };
        const keys = Object.keys(row);
        try {
          await conn.query(
            `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(",")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(",")})`,
            Object.values(row).map(value),
          );
        } catch (error) {
          // Match the Prisma adapter's translation of PostgreSQL unique violations.
          if (error.code === "23505")
            throw new Prisma.PrismaClientKnownRequestError("Unique constraint violation", {
              code: "P2002",
              clientVersion: Prisma.prismaVersion.client,
            });
          throw error;
        }
        return row;
      };
    const find = async ({ where }) => {
      const row = (await conn.query('SELECT * FROM "InventorySupply" WHERE id = $1', [where.id]))
        .rows[0];
      if (!row) return null;
      for (const k of ["stockQty", "lowStockThreshold", "standardUnitCost"])
        if (row[k] != null) row[k] = new Prisma.Decimal(row[k]);
      if (row.withdrawalPresetQuantities)
        row.withdrawalPresetQuantities = row.withdrawalPresetQuantities.map(
          (amount) => new Prisma.Decimal(amount),
        );
      row.updatedAt = new Date(row.updatedAt);
      return row;
    };
    const update = async ({ where, data }) => {
      const keys = Object.keys(data);
      const values = keys.map((k) =>
        Array.isArray(data[k]) ? data[k].map(value) : value(data[k]?.increment ?? data[k]),
      );
      const assignments = keys.map(
        (k, i) => `"${k}" = ${data[k]?.increment !== undefined ? `"${k}" + ` : ""}$${i + 1}`,
      );
      const conditions = [`id = $${values.push(where.id)}`];
      if (where.trackStock) conditions.push('"trackStock" = true');
      if (where.stockQty?.gte !== undefined)
        conditions.push(`"stockQty" >= $${values.push(value(where.stockQty.gte))}`);
      const result = await conn.query(
        `UPDATE "InventorySupply" SET ${assignments.join(",")}, "updatedAt" = clock_timestamp() WHERE ${conditions.join(" AND ")} RETURNING id`,
        values,
      );
      return { count: result.rows.length };
    };
    return {
      $queryRaw: async (strings, ...params) =>
        (
          await conn.query(
            strings.reduce((sql, part, i) => sql + (i ? `$${i}` : "") + part, ""),
            params.map(value),
          )
        ).rows,
      inventorySupply: {
        create: insert("InventorySupply"),
        findUnique: find,
        findMany: async ({ where }) => {
          const rows = (await conn.query('SELECT id FROM "InventorySupply" ORDER BY id')).rows;
          const supplies = await Promise.all(rows.map(({ id }) => find({ where: { id } })));
          return supplies.filter(
            (supply) =>
              (!where.id?.in || where.id.in.includes(supply.id)) &&
              (where.isActive === undefined || supply.isActive === where.isActive) &&
              (where.trackStock === undefined || supply.trackStock === where.trackStock) &&
              (where.lowStockAlertsEnabled === undefined ||
                supply.lowStockAlertsEnabled === where.lowStockAlertsEnabled),
          );
        },
        findUniqueOrThrow: find,
        update,
        updateMany: update,
      },
      product: {
        findMany: async ({ where }) =>
          where.id.in.includes("bread")
            ? [
                {
                  id: "bread",
                  name: "Bread",
                  recipeVersions: [
                    {
                      isActive: true,
                      effectiveFrom: new Date("2026-01-01"),
                      effectiveTo: null,
                      yieldQuantity: new Prisma.Decimal(1),
                      ingredients: [{ supplyId: "flour", quantity: new Prisma.Decimal(100) }],
                    },
                  ],
                },
              ]
            : [],
      },
      supplierInvoiceItem: {
        findMany: async () => [
          {
            itemName: "Flour",
            itemUnit: "bag",
            quantity: new Prisma.Decimal(2),
            supplierCatalogItem: {
              inventorySupply: {
                ...(await find({ where: { id: "flour" } })),
                purchaseUnitConversions: [
                  {
                    purchaseUnit: "bag",
                    isActive: true,
                    canonicalQuantity: new Prisma.Decimal(100),
                  },
                ],
              },
            },
          },
        ],
      },
      inventoryCountSession: {
        findUnique: async ({ where }) => {
          const [session] = (
            await conn.query('SELECT * FROM "InventoryCountSession" WHERE id = $1', [where.id])
          ).rows;
          if (!session) return null;
          const lines = (
            await conn.query('SELECT * FROM "InventoryCountLine" WHERE "sessionId" = $1', [
              where.id,
            ])
          ).rows;
          return { ...session, lines };
        },
      },
      stockEvent: { create: insert("StockEvent") },
      inventoryMovement: {
        create: insert("InventoryMovement"),
        findFirst: async ({ where }) =>
          (
            await conn.query(
              'SELECT id FROM "InventoryMovement" WHERE id = $1 AND "supplyId" = $2',
              [where.id, where.supplyId],
            )
          ).rows[0] ?? null,
      },
      auditLog: { create: insert("AuditLog") },
    };
  }
  const prisma = {
    ...adapter(db),
    $transaction: (fn) => db.transaction((conn) => fn(adapter(conn))),
  };
  const refreshedPaths = [];
  const emails = [];
  const ledger = load("src/lib/inventory/stock-ledger.ts", {
    "@prisma/client": client,
    "@/lib/prisma": { prisma },
    "@/lib/inventory/inventory-domain": domain,
    "@/lib/inventory/cafeteria-context": context,
    "@/lib/inventory/supply-movements": usage,
    "./stock-status": status,
  });
  const inventory = load("src/lib/inventory/inventory.ts", {
    "@prisma/client": client,
    resend: {
      Resend: class {
        emails = {
          send: async (message) => {
            emails.push(message);
            return { error: null };
          },
        };
      },
    },
    "./stock-status": status,
    "@/lib/prisma": { prisma },
    "@/lib/inventory/inventory-domain": domain,
    "@/lib/inventory/stock-ledger": ledger,
  });
  const dependencies = {
    "@prisma/client": client,
    "@/lib/prisma": { prisma },
    "next/cache": {
      revalidatePath(path) {
        refreshedPaths.push(path);
      },
    },
    "@/lib/auth/permissions": permissions,
    "@/lib/auth/require-permission": {
      requirePermission: async (permission) => {
        const user = { id: actorId, role: actorRole };
        if (!permissions.hasPermission(user, permission)) throw new Error("Unauthorized");
        return user;
      },
    },
    "@/lib/inventory/inventory": {
      ...inventory,
      sendInventoryAlerts: async (alerts) => {
        if (failEmail) throw new Error("forced email failure");
        return inventory.sendInventoryAlerts(alerts);
      },
    },
    "@/lib/inventory/supply-movements": usage,
    "@/lib/inventory/supply-units": units,
    "@/lib/inventory/inventory-domain": domain,
    "@/lib/inventory/movement-date": dates,
    "@/lib/inventory/cafeteria-context": omitContext
      ? {
          ...context,
          configureInventoryCafeteria: async () => {},
          configureSupplyCreationCafeteria: async () => {},
        }
      : context,
    "@/lib/posthog-server": { getPostHogClient: () => null },
  };
  return {
    db,
    refreshedPaths,
    emails,
    sendDigest: inventory.sendDailyInventorySupplyDigest,
    runSale: () =>
      prisma.$transaction((tx) =>
        inventory.deductProductInventoryForSale(
          tx,
          [{ productId: "bread", qty: 2 }],
          "order-1",
          actorId,
        ),
      ),
    runReceipt: () =>
      prisma.$transaction((tx) => ledger.recordSupplierInvoiceReceipts(tx, "invoice-1", actorId)),
    approveCount: () => ledger.approveInventoryCount("old-count", actorId),
    setActor(id, role = "ADMIN") {
      actorId = id;
      actorRole = role;
    },
    ...load("src/app/inventory/actions.ts", dependencies),
    ...load("src/app/admin/(operations)/inventory/actions.ts", dependencies),
  };
}
function form(overrides = {}) {
  const data = new FormData();
  for (const [key, v] of Object.entries({
    supplyId: "flour",
    stockUnit: units.supplyStockUnit({ unit: "kg", canonicalUnit: "GRAM" }).token,
    quantity: "0.5",
    movementDate: "2026-01-02",
    ...overrides,
  }))
    data.set(key, v);
  return data;
}
async function balances(db) {
  return (
    await db.query(`SELECT "stockQty"::text AS stock, (SELECT count(*)::int FROM "StockEvent") AS events,
    (SELECT count(*)::int FROM "InventoryMovement" WHERE id <> 'legacy') AS movements FROM "InventorySupply" WHERE id='flour'`)
  ).rows[0];
}

test("reproduces the reported missing cafeteria error and rolls back the deduction", async () => {
  const f = await fixture({ omitContext: true });
  try {
    assert.equal((await f.takeSupplyInventory(form())).ok, false);
    assert.deepEqual(await balances(f.db), { stock: "3000.000000", events: 0, movements: 0 });
  } finally {
    await f.db.close();
  }
});

test("withdrawal records the right cafeteria and past date in both histories", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.takeSupplyInventory(form())).ok, true);
    assert.deepEqual(await balances(f.db), { stock: "2500.000000", events: 1, movements: 1 });
    const rows = (
      await f.db.query(`SELECT "cafeteriaId", "occurredAt"::text AS date FROM "StockEvent"
      UNION ALL SELECT "cafeteriaId", "occurredAt"::text FROM "InventoryMovement" WHERE id <> 'legacy'`)
    ).rows;
    assert.equal(rows.length, 2);
    for (const row of rows) {
      assert.equal(row.cafeteriaId, "cafe-a");
      assert.equal(row.date, "2026-01-02 09:00:00");
    }
    assert.equal(
      (
        await f.db.query(
          `SELECT "occurredAt" = "createdAt" AS preserved FROM "InventoryMovement" WHERE id='legacy'`,
        )
      ).rows[0].preserved,
      true,
    );
    assert.ok(
      !(await f.db.query(`SELECT current_setting('app.cafeteria_id', true) AS setting`)).rows[0]
        .setting,
    );
  } finally {
    await f.db.close();
  }
});

test("restock and metadata edits inherit cafeteria; a stock correction stays current", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.adjustSupplyInventory(form({ quantity: "1.25" }))).ok, true);
    assert.equal((await balances(f.db)).stock, "4250.000000");
    const version = new Date(
      (await f.db.query(`SELECT "updatedAt" FROM "InventorySupply" WHERE id='flour'`)).rows[0]
        .updatedAt,
    ).toISOString();
    assert.equal(
      (
        await f.editSupply(
          form({
            name: "Wheat flour",
            unit: "g",
            stockQty: "4250",
            lowStockThreshold: "1000",
            version,
          }),
        )
      ).ok,
      true,
    );
    assert.equal(
      (await f.db.query(`SELECT "cafeteriaId" FROM "AuditLog"`)).rows[0].cafeteriaId,
      "cafe-a",
    );
    assert.equal(
      (
        await f.updateSupplyInventory(
          form({
            stockUnit: units.supplyStockUnit({ unit: "g", canonicalUnit: "GRAM" }).token,
            stockQty: "4000",
            lowStockThreshold: "1000",
          }),
        )
      ).ok,
      true,
    );
    const latest = (
      await f.db.query(
        `SELECT "occurredAt" AT TIME ZONE 'UTC' AS "occurredAt" FROM "StockEvent" ORDER BY "createdAt" DESC LIMIT 1`,
      )
    ).rows[0];
    assert.ok(new Date(latest.occurredAt).getTime() > Date.now() - 60000);
  } finally {
    await f.db.close();
  }
});

test("invalid inputs and cross-cafeteria requests leave stock and histories unchanged", async () => {
  const f = await fixture();
  try {
    for (const input of [
      { quantity: "4" },
      { quantity: "-1" },
      { movementDate: "2099-01-01" },
      { movementDate: "2026-02-30" },
      { stockUnit: "stale" },
      { supplyId: "other" },
    ]) {
      assert.equal((await f.takeSupplyInventory(form(input))).ok, false);
      assert.deepEqual(await balances(f.db), { stock: "3000.000000", events: 0, movements: 0 });
    }
  } finally {
    await f.db.close();
  }
});

test("a history failure rolls back the stock event and balance together", async () => {
  const f = await fixture({ failMovement: true });
  try {
    assert.equal((await f.takeSupplyInventory(form())).ok, false);
    assert.deepEqual(await balances(f.db), { stock: "3000.000000", events: 0, movements: 0 });
  } finally {
    await f.db.close();
  }
});

test("date-only entries use Nairobi noon; today and older clients retain the actual time", () => {
  const now = new Date("2026-11-18T22:00:00Z");
  assert.equal(dates.inventoryMovementDate(null, "ADMIN", now).toISOString(), now.toISOString());
  assert.equal(
    dates.inventoryMovementDate("2026-11-19", "ADMIN", now).toISOString(),
    now.toISOString(),
  );
  assert.equal(
    dates.inventoryMovementDate("2026-11-18", "ADMIN", now).toISOString(),
    "2026-11-18T09:00:00.000Z",
  );
  const range = dates.inventoryDateRange("2026-11-18");
  assert.equal(range.gte.toISOString(), "2026-11-17T21:00:00.000Z");
  assert.equal(range.lt.toISOString(), "2026-11-18T21:00:00.000Z");
  for (const date of ["", "2026-02-29", "2026-11-20"])
    assert.throws(() => dates.inventoryMovementDate(date, "ADMIN", now), /valid inventory date/);
});

test("restricted inventory dates follow Nairobi midnight and ignore stale submitted dates", () => {
  const beforeMidnight = new Date("2026-11-18T20:59:59Z");
  const afterMidnight = new Date("2026-11-18T21:00:00Z");
  const previousDate = "2026-11-18";

  assert.equal(
    dates.inventoryDateSelection("Cabitaan", previousDate, beforeMidnight).selectedDate,
    previousDate,
  );
  const selection = dates.inventoryDateSelection("Cabitaan", previousDate, afterMidnight);
  assert.equal(selection.canSelectDate, false);
  assert.equal(selection.selectedDate, "2026-11-19");
  assert.equal(dates.inventoryMovementDate(previousDate, "Cabitaan", afterMidnight), afterMidnight);

  for (const role of ["ADMIN", "MANAGER"]) {
    const selection = dates.inventoryDateSelection(role, previousDate, afterMidnight);
    assert.equal(selection.canSelectDate, true);
    assert.equal(selection.selectedDate, previousDate);
    assert.equal(
      dates.inventoryMovementDate(previousDate, role, afterMidnight).toISOString(),
      "2026-11-18T09:00:00.000Z",
    );
  }
});

test("Cabitaan withdrawals and restocks record the current time in both histories", async () => {
  const f = await fixture({ actorRole: "Cabitaan" });
  try {
    const before = Date.now();
    assert.equal((await f.takeSupplyInventory(form())).ok, true);
    assert.equal((await f.adjustSupplyInventory(form())).ok, true);
    const after = Date.now();
    const { rows } = await f.db.query(`
      SELECT "occurredAt" AT TIME ZONE 'UTC' AS date FROM "StockEvent"
      UNION ALL
      SELECT "occurredAt" AT TIME ZONE 'UTC' AS date FROM "InventoryMovement" WHERE id <> 'legacy'
    `);
    assert.equal(rows.length, 4);
    for (const row of rows) {
      const timestamp = new Date(row.date).getTime();
      assert.ok(timestamp >= before && timestamp <= after, `Unexpected movement time: ${row.date}`);
    }
  } finally {
    await f.db.close();
  }
});

function newSupplyForm(overrides = {}) {
  return form({
    name: "Sugar",
    unit: "kg",
    stockQty: "1.25",
    lowStockThreshold: "0.5",
    ...overrides,
  });
}

async function assertNoCafeteriaContext(db) {
  const { setting } = (
    await db.query(`SELECT current_setting('app.cafeteria_id', true) AS setting`)
  ).rows[0];
  assert.ok(!setting, "cafeteria context must not outlive its transaction");
}

test("supply creation reproduces the missing cafeteria error when context is omitted", async () => {
  const f = await fixture({ omitContext: true });
  try {
    assert.equal((await f.createSupply(newSupplyForm())).ok, false);
    assert.equal(
      (await f.db.query('SELECT count(*)::int AS count FROM "InventorySupply"')).rows[0].count,
      2,
    );
    assert.deepEqual(f.refreshedPaths, []);
    await assertNoCafeteriaContext(f.db);
  } finally {
    await f.db.close();
  }
});

test("supply creation uses staff ownership and converts quantities before refreshing both pages", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.createSupply(newSupplyForm({ cafeteriaId: "cafe-b" }))).ok, true);
    const row = (
      await f.db.query(`SELECT "cafeteriaId", "stockQty"::text AS stock,
      "lowStockThreshold"::text AS threshold, "canonicalUnit", "quantityCoverage", "isActive",
      "inventoryAlertStatus" FROM "InventorySupply" WHERE name='Sugar'`)
    ).rows[0];
    assert.deepEqual(row, {
      cafeteriaId: "cafe-a",
      stock: "1250.000000",
      threshold: "500.000000",
      canonicalUnit: "GRAM",
      quantityCoverage: "COMPLETE",
      isActive: true,
      inventoryAlertStatus: "OK",
    });
    assert.deepEqual(f.refreshedPaths, ["/admin/inventory", "/inventory"]);
    await assertNoCafeteriaContext(f.db);

    f.setActor("other-staff");
    assert.equal(
      (await f.createSupply(newSupplyForm({ name: "Salt", cafeteriaId: "cafe-a" }))).ok,
      true,
    );
    assert.equal(
      (await f.db.query(`SELECT "cafeteriaId" FROM "InventorySupply" WHERE name='Salt'`)).rows[0]
        .cafeteriaId,
      "cafe-b",
    );
    await assertNoCafeteriaContext(f.db);
  } finally {
    await f.db.close();
  }
});

test("supply creation rejects missing staff and missing cafeteria ownership", async () => {
  const f = await fixture({ actorId: "missing" });
  try {
    let result = await f.createSupply(newSupplyForm());
    assert.equal(result.ok, false);
    assert.match(result.error, /staff|sign in/i);

    f.setActor("staff");
    await f.db.exec('ALTER TABLE "Staff" ALTER COLUMN "cafeteriaId" DROP NOT NULL');
    for (const cafeteriaId of [null, ""]) {
      await f.db.query('UPDATE "Staff" SET "cafeteriaId"=$1 WHERE id=$2', [cafeteriaId, "staff"]);
      result = await f.createSupply(newSupplyForm());
      assert.equal(result.ok, false);
      assert.match(result.error, /cafeteria/i);
    }
    assert.equal(
      (await f.db.query('SELECT count(*)::int AS count FROM "InventorySupply"')).rows[0].count,
      2,
    );
    assert.deepEqual(f.refreshedPaths, []);
    await assertNoCafeteriaContext(f.db);
  } finally {
    await f.db.close();
  }
});

test("supply creation supports the original schema without cafeteria columns", async () => {
  const f = await fixture();
  try {
    for (const table of ["Staff", "InventorySupply", "StockEvent", "InventoryMovement", "AuditLog"])
      await f.db.exec(`ALTER TABLE "${table}" DROP COLUMN "cafeteriaId"`);
    assert.equal((await f.createSupply(newSupplyForm())).ok, true);
    assert.equal(
      (
        await f.db.query(
          `SELECT "stockQty"::text AS stock FROM "InventorySupply" WHERE name='Sugar'`,
        )
      ).rows[0].stock,
      "1250.000000",
    );
    await assertNoCafeteriaContext(f.db);
  } finally {
    await f.db.close();
  }
});

test("supply creation preserves validation, zero defaults, counted units, and duplicate errors", async () => {
  const f = await fixture();
  try {
    for (const [overrides, field] of [
      [{ name: "" }, "name"],
      [{ unit: "custom package" }, "unit"],
      [{ stockQty: "-1" }, "stockQty"],
      [{ lowStockThreshold: "invalid" }, "lowStockThreshold"],
    ]) {
      const result = await f.createSupply(newSupplyForm(overrides));
      assert.equal(result.ok, false);
      assert.equal(result.field, field);
    }
    assert.deepEqual(f.refreshedPaths, []);
    assert.equal(
      (
        await f.createSupply(
          newSupplyForm({
            unit: "carton",
            countAsEntered: "yes",
            stockQty: "",
            lowStockThreshold: "",
          }),
        )
      ).ok,
      true,
    );
    const row = (
      await f.db.query(`SELECT "stockQty"::text AS stock, "lowStockThreshold"::text AS threshold,
      "canonicalUnit" FROM "InventorySupply" WHERE name='Sugar'`)
    ).rows[0];
    assert.deepEqual(row, { stock: "0.000000", threshold: "0.000000", canonicalUnit: "PIECE" });
    const result = await f.createSupply(newSupplyForm({ name: "Flour" }));
    assert.equal(result.ok, false);
    assert.equal(result.field, "name");
    assert.equal(result.error, "A supply with this name and unit already exists.");
    assert.equal(f.refreshedPaths.length, 2);
    await assertNoCafeteriaContext(f.db);
  } finally {
    await f.db.close();
  }
});

test("a failed supply insert rolls back cafeteria context and allows a clean retry", async () => {
  const f = await fixture();
  try {
    await f.db.exec(
      `ALTER TABLE "InventorySupply" ADD CONSTRAINT reject_sugar CHECK (name <> 'Sugar')`,
    );
    assert.equal((await f.createSupply(newSupplyForm())).ok, false);
    assert.equal(
      (await f.db.query('SELECT count(*)::int AS count FROM "InventorySupply"')).rows[0].count,
      2,
    );
    assert.deepEqual(f.refreshedPaths, []);
    await assertNoCafeteriaContext(f.db);
    await f.db.exec('ALTER TABLE "InventorySupply" DROP CONSTRAINT reject_sugar');
    assert.equal((await f.createSupply(newSupplyForm())).ok, true);
    await assertNoCafeteriaContext(f.db);
  } finally {
    await f.db.close();
  }
});

test("a confirmation ID can deduct stock only once, even when submitted concurrently", async () => {
  const f = await fixture({ failEmail: true });
  try {
    const movementId = "6f03e126-fe02-4ceb-95ae-f77827c05095";
    const results = await Promise.all([
      f.takeSupplyInventory(form({ movementId })),
      f.takeSupplyInventory(form({ movementId })),
    ]);
    const [confirmed] = results.filter((result) => result.ok);
    assert.equal(results.filter((result) => result.ok).length, 1);
    assert.equal(confirmed.email, "failed");
    assert.equal(confirmed.confirmed.name, "Flour");
    assert.equal(confirmed.confirmed.quantity, "0.5");
    assert.equal(confirmed.confirmed.unit, "kg");
    assert.deepEqual(await balances(f.db), { stock: "2500.000000", events: 1, movements: 1 });
  } finally {
    await f.db.close();
  }
});

test("staff withdrawals reject fractional counted units and retain a legacy remainder", async () => {
  const f = await fixture();
  try {
    await f.db.query(
      `UPDATE "InventorySupply" SET "stockQty" = 2.5, unit = 'box', "canonicalUnit" = 'PIECE' WHERE id = 'flour'`,
    );
    const stockUnit = units.supplyStockUnit({ unit: "box", canonicalUnit: "PIECE" }).token;
    for (const quantity of ["0.5", "2.5", "3", "", "NaN", "-1", "0"]) {
      assert.equal((await f.takeSupplyInventory(form({ stockUnit, quantity }))).ok, false);
      assert.deepEqual(await balances(f.db), { stock: "2.500000", events: 0, movements: 0 });
    }
    assert.equal((await f.takeSupplyInventory(form({ stockUnit, quantity: "2" }))).ok, true);
    assert.deepEqual(await balances(f.db), { stock: "0.500000", events: 1, movements: 1 });
  } finally {
    await f.db.close();
  }
});

test("the photo migration leaves existing stock and photos optional", async () => {
  const f = await fixture();
  try {
    await f.db.exec(
      readFileSync(
        "prisma/migrations/20261220090000_add_inventory_supply_photo/migration.sql",
        "utf8",
      ),
    );
    assert.deepEqual(await balances(f.db), { stock: "3000.000000", events: 0, movements: 0 });
    assert.equal(
      (await f.db.query(`SELECT "imageKey" FROM "InventorySupply" WHERE id='flour'`)).rows[0]
        .imageKey,
      null,
    );
  } finally {
    await f.db.close();
  }
});

async function presetSupply(db, id) {
  const [supply] = (await db.query('SELECT * FROM "InventorySupply" WHERE id = $1', [id])).rows;
  const { factor, token } = units.supplyStockUnit(supply);
  return {
    ...supply,
    stockUnit: token,
    factor: factor.toFixed(),
    stockCanonical: supply.stockQty,
    quickWithdrawalAmounts: supply.withdrawalPresetQuantities.map((amount) =>
      units.supplyDisplayQuantity(new Prisma.Decimal(amount), factor),
    ),
    version: new Date(supply.updatedAt).toISOString(),
  };
}

test("per-supply quick amounts are exact, admin-only and independent of stock", async () => {
  const f = await fixture();
  try {
    await f.db.exec(presetMigration);
    await f.db.exec(`
      INSERT INTO "InventorySupply" (id, name, unit, "stockQty", "canonicalUnit", "cafeteriaId")
      VALUES ('cups', 'Cups', 'box', 12, 'PIECE', 'cafe-a')
    `);
    const flour = await presetSupply(f.db, "flour");
    const cups = await presetSupply(f.db, "cups");
    const flourForm = form({
      version: flour.version,
      withdrawalPreset1: "0.75",
      withdrawalPreset3: "0,25",
    });
    assert.deepEqual(Array.from(mobile.withdrawalPresets(flour)), ["0.5", "1", "2"]);
    assert.deepEqual(Array.from(mobile.withdrawalPresets(cups)), ["1", "2", "5"]);

    f.setActor("staff", "Cabitaan");
    await assert.rejects(f.saveWithdrawalPresets(flourForm), /Unauthorized/);
    f.setActor("other-staff");
    assert.equal((await f.saveWithdrawalPresets(flourForm)).ok, false);
    f.setActor("staff");
    assert.equal(
      (await f.saveWithdrawalPresets(form({ version: "stale", withdrawalPreset1: "0.25" }))).ok,
      false,
    );
    const duplicate = await f.saveWithdrawalPresets(
      form({ version: flour.version, withdrawalPreset1: "0.25", withdrawalPreset2: "0.250" }),
    );
    assert.equal(duplicate.field, "withdrawalPreset2");
    const fractional = await f.saveWithdrawalPresets(
      form({ supplyId: "cups", version: cups.version, withdrawalPreset1: "1.5" }),
    );
    assert.equal(fractional.field, "withdrawalPreset1");
    assert.deepEqual(f.refreshedPaths, []);

    assert.equal((await f.saveWithdrawalPresets(flourForm)).ok, true);
    assert.deepEqual(f.refreshedPaths, ["/admin/inventory/flour", "/inventory"]);
    assert.equal(
      (
        await f.saveWithdrawalPresets(
          form({ supplyId: "cups", version: cups.version, withdrawalPreset1: "25" }),
        )
      ).ok,
      true,
    );
    const savedFlour = await presetSupply(f.db, "flour");
    const savedCups = await presetSupply(f.db, "cups");
    assert.deepEqual(savedFlour.quickWithdrawalAmounts, ["0.75", "0.25"]);
    assert.deepEqual(savedCups.quickWithdrawalAmounts, ["25"]);
    assert.ok(mobile.withdrawalPreview(savedCups, "25").error);
    assert.deepEqual(await balances(f.db), { stock: "3000.000000", events: 0, movements: 0 });

    const audit = await f.db.query(`
      SELECT "previousValue", "newValue" FROM "AuditLog"
      WHERE action = 'inventory.supply.withdrawal-presets.edited' AND "entityId" = 'flour'
    `);
    assert.deepEqual(audit.rows, [
      {
        previousValue: { canonicalUnit: "GRAM", quantities: [] },
        newValue: { canonicalUnit: "GRAM", quantities: ["750", "250"] },
      },
    ]);

    assert.equal(
      (
        await f.editSupply(
          form({
            version: savedFlour.version,
            name: "Flour",
            unit: "g",
            stockQty: "3000",
            lowStockThreshold: "1000",
          }),
        )
      ).ok,
      true,
    );
    const inGrams = await presetSupply(f.db, "flour");
    const shortcuts = mobile.withdrawalPresets(inGrams);
    assert.deepEqual(Array.from(shortcuts), ["750", "250"]);
    assert.equal(mobile.withdrawalPreview(inGrams, shortcuts[1]).remaining, "2750");
    assert.deepEqual(await balances(f.db), { stock: "3000.000000", events: 0, movements: 0 });

    const confirmation = form({
      stockUnit: inGrams.stockUnit,
      quantity: shortcuts[1],
      movementId: "20f2a92d-2272-4b84-a4d5-a420a151da5c",
    });
    assert.equal((await f.takeSupplyInventory(confirmation)).ok, true);
    assert.equal((await f.takeSupplyInventory(confirmation)).ok, false);
    assert.deepEqual(await balances(f.db), { stock: "2750.000000", events: 1, movements: 1 });

    const current = await presetSupply(f.db, "flour");
    assert.equal((await f.saveWithdrawalPresets(form({ version: current.version }))).ok, true);
    const reset = await presetSupply(f.db, "flour");
    assert.deepEqual(reset.quickWithdrawalAmounts, []);
    assert.deepEqual(Array.from(mobile.withdrawalPresets(reset)), ["100", "250", "500"]);
  } finally {
    await f.db.close();
  }
});

async function settings(f, overrides = {}) {
  const supplyId = overrides.supplyId ?? "flour";
  const [supply] = (
    await f.db.query('SELECT "updatedAt" FROM "InventorySupply" WHERE id = $1', [supplyId])
  ).rows;
  return form({
    version: new Date(supply.updatedAt).toISOString(),
    trackStock: "false",
    lowStockAlertsEnabled: "false",
    confirmTracking: "yes",
    ...overrides,
  });
}

test("migration preserves balances, defaults, and historical movement quantities", async () => {
  const f = await fixture();
  try {
    const [supply] = (
      await f.db.query(
        'SELECT "trackStock", "lowStockAlertsEnabled" FROM "InventorySupply" WHERE id = $1',
        ["flour"],
      )
    ).rows;
    assert.deepEqual(supply, { trackStock: true, lowStockAlertsEnabled: true });
    const [movement] = (
      await f.db.query(
        'SELECT "affectsStock", "quantityBefore", "quantityAfter" FROM "InventoryMovement" WHERE id = $1',
        ["legacy"],
      )
    ).rows;
    assert.deepEqual(movement, { affectsStock: true, quantityBefore: "2", quantityAfter: "1" });
    await assert.rejects(f.db.exec('UPDATE "InventorySupply" SET "trackStock" = false'));
    await assert.rejects(f.db.exec('UPDATE "InventoryMovement" SET "quantityAfter" = NULL'));
  } finally {
    await f.db.close();
  }
});

test("manager can change one supply and staff and foreign cafeteria requests cannot", async () => {
  const f = await fixture({ actorRole: "Cabitaan" });
  try {
    assert.equal((await f.saveSupplyStockPreferences(await settings(f))).ok, false);
    assert.equal((await f.createSupply(newSupplyForm({ trackStock: "false" }))).ok, false);
    f.setActor("staff", "MANAGER");
    assert.equal(
      (await f.saveSupplyStockPreferences(await settings(f, { lowStockAlertsEnabled: "true" }))).ok,
      false,
    );
    assert.equal(
      (await f.saveSupplyStockPreferences(await settings(f, { supplyId: "other" }))).ok,
      false,
    );
    assert.equal((await f.saveSupplyStockPreferences(await settings(f))).ok, true);
    const rows = (await f.db.query('SELECT id, "trackStock" FROM "InventorySupply" ORDER BY id'))
      .rows;
    assert.deepEqual(rows, [
      { id: "flour", trackStock: false },
      { id: "other", trackStock: true },
    ]);
  } finally {
    await f.db.close();
  }
});

test("untracked withdrawals at zero and above a retained balance preserve usage only", async () => {
  const f = await fixture();
  try {
    assert.equal(
      (await f.createSupply(newSupplyForm({ trackStock: "false", stockQty: "invalid" }))).ok,
      true,
    );
    const [created] = (
      await f.db.query(
        'SELECT id, "stockQty", "lowStockThreshold", "inventoryAlertStatus" FROM "InventorySupply" WHERE name = $1',
        ["Sugar"],
      )
    ).rows;
    assert.equal(created.stockQty, "0.000000");
    assert.equal(created.lowStockThreshold, "0.000000");
    assert.equal(created.inventoryAlertStatus, "OK");
    assert.equal(
      (await f.takeSupplyInventory(form({ supplyId: created.id, quantity: "2" }))).email,
      "none",
    );
    assert.equal((await f.saveSupplyStockPreferences(await settings(f))).ok, true);
    assert.equal((await f.adjustSupplyInventory(form({ quantity: "1" }))).ok, false);
    const movementId = "6f03e126-fe02-4ceb-95ae-f77827c05095";
    const withdrawal = form({
      quantity: "20",
      movementId,
      trackStock: "true",
      lowStockAlertsEnabled: "true",
    });
    assert.equal((await f.takeSupplyInventory(withdrawal)).email, "none");
    assert.equal((await f.takeSupplyInventory(withdrawal)).ok, false);
    const [movement] = (
      await f.db.query(
        'SELECT delta, "affectsStock", "quantityBefore", "quantityAfter", "actorUserId" FROM "InventoryMovement" WHERE id = $1',
        [movementId],
      )
    ).rows;
    assert.deepEqual(movement, {
      delta: "-20000",
      affectsStock: false,
      quantityBefore: null,
      quantityAfter: null,
      actorUserId: "staff",
    });
    assert.deepEqual(await balances(f.db), { stock: "3000.000000", events: 0, movements: 2 });
    assert.equal(f.emails.length, 0);
  } finally {
    await f.db.close();
  }
});

test("muted tracked stock decrements to OUT without email and the eligible neighbor still alerts", async () => {
  const f = await fixture();
  try {
    assert.equal(
      (await f.saveSupplyStockPreferences(await settings(f, { trackStock: "true" }))).ok,
      true,
    );
    assert.equal((await f.takeSupplyInventory(form({ quantity: "3" }))).email, "none");
    const [supply] = (
      await f.db.query('SELECT "inventoryAlertStatus" FROM "InventorySupply" WHERE id = $1', [
        "flour",
      ])
    ).rows;
    assert.equal(supply.inventoryAlertStatus, "OUT");
    assert.deepEqual(await balances(f.db), { stock: "0.000000", events: 1, movements: 1 });
    f.setActor("other-staff", "MANAGER");
    assert.equal(
      (await f.takeSupplyInventory(form({ supplyId: "other", quantity: "3" }))).email,
      "sent",
    );
    assert.equal(f.emails.length, 1);
    const digest = await f.sendDigest();
    assert.equal(digest.outOfStockCount, 1);
    assert.match(f.emails[1].html, /Other flour/);
    assert.doesNotMatch(f.emails[1].html, />Flour</);
    assert.equal(
      (await f.saveSupplyStockPreferences(await settings(f, { supplyId: "other" }))).ok,
      true,
    );
    assert.equal((await f.sendDigest()).reason, "no_eligible_supplies");
  } finally {
    await f.db.close();
  }
});

test("resuming at zero records an audited adjustment without replay or email", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.saveSupplyStockPreferences(await settings(f))).ok, true);
    assert.equal((await f.takeSupplyInventory(form({ quantity: "10" }))).ok, true);
    assert.equal(
      (
        await f.saveSupplyStockPreferences(
          await settings(f, {
            trackStock: "true",
            stockQty: "0",
            lowStockThreshold: "1",
            lowStockAlertsEnabled: "true",
          }),
        )
      ).ok,
      true,
    );
    assert.deepEqual(await balances(f.db), { stock: "0.000000", events: 1, movements: 2 });
    const [event] = (await f.db.query('SELECT reason, "quantityDelta" FROM "StockEvent"')).rows;
    assert.match(event.reason, /physical count/i);
    assert.equal(event.quantityDelta, "-3000");
    const [state] = (
      await f.db.query(
        'SELECT "inventoryAlertStatus", "trackingRevision" FROM "InventorySupply" WHERE id = $1',
        ["flour"],
      )
    ).rows;
    assert.deepEqual(state, { inventoryAlertStatus: "OUT", trackingRevision: 2 });
    const audits = (await f.db.query('SELECT "newValue" FROM "AuditLog" ORDER BY id')).rows;
    assert.equal(audits.at(-1).newValue.openingCount, "0");
    assert.equal(f.emails.length, 0);
  } finally {
    await f.db.close();
  }
});

test("untracked recipe consumption and invoice receipts leave stock frozen", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.runReceipt()).recorded, 1);
    assert.deepEqual(await balances(f.db), { stock: "3200.000000", events: 1, movements: 0 });
    assert.equal((await f.saveSupplyStockPreferences(await settings(f))).ok, true);
    assert.equal((await f.runReceipt()).recorded, 0);
    assert.equal((await f.runSale()).length, 0);
    assert.deepEqual(await balances(f.db), { stock: "3200.000000", events: 1, movements: 1 });
    const [usage] = (
      await f.db.query(
        'SELECT delta, "sourceId", "affectsStock", "standardUnitCostSnapshot" FROM "InventoryMovement" WHERE reason = $1',
        ["RECIPE_USAGE"],
      )
    ).rows;
    assert.deepEqual(usage, {
      delta: "-200",
      sourceId: "order-1",
      affectsStock: false,
      standardUnitCostSnapshot: "0.01",
    });
  } finally {
    await f.db.close();
  }
});

test("a count remains stale even after tracking is resumed", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.saveSupplyStockPreferences(await settings(f))).ok, true);
    await assert.rejects(f.approveCount(), /start a new count/i);
    assert.equal(
      (
        await f.saveSupplyStockPreferences(
          await settings(f, {
            trackStock: "true",
            stockQty: "3",
            lowStockThreshold: "1",
          }),
        )
      ).ok,
      true,
    );
    await assert.rejects(f.approveCount(), /start a new count/i);
    assert.deepEqual(await balances(f.db), { stock: "3000.000000", events: 0, movements: 0 });
  } finally {
    await f.db.close();
  }
});

test("mobile quantity entry ignores the balance only for untracked supplies", () => {
  const supply = {
    hasUnitMapping: true,
    stockQty: null,
    stockCanonical: null,
    canonicalUnit: "GRAM",
    status: "NOT_TRACKED",
    factor: "1000",
    step: "0.000000001",
    quickWithdrawalAmounts: ["2"],
  };
  assert.equal(mobile.isWithdrawable(supply, true), true);
  assert.equal(mobile.withdrawalPreview(supply, "2").error, undefined);
  assert.equal(mobile.withdrawalPreview(supply, "2").remaining, undefined);
  assert.equal(mobile.steppedWithdrawal(supply, "2", 1), "2.5");
  assert.equal(mobile.withdrawalPresets(supply)[0], "2");
  assert.match(mobile.withdrawalPreview(supply, "0.0000000001").error, /decimal places/i);
  assert.match(
    mobile.withdrawalPreview({ ...supply, canonicalUnit: "PIECE", factor: "1" }, "0.5").error,
    /whole/i,
  );
  assert.match(
    mobile.withdrawalPreview({ ...supply, stockCanonical: "1000" }, "2").error,
    /available/i,
  );
});

test("a mode change racing a withdrawal, receipt and restock cannot mix stock and usage", async () => {
  const f = await fixture();
  try {
    const disable = await settings(f);
    const withdrawal = form({
      quantity: "20",
      movementId: "6f03e126-fe02-4ceb-95ae-f77827c05095",
    });
    const [mode, taken, receipt, restock] = await Promise.all([
      f.saveSupplyStockPreferences(disable),
      f.takeSupplyInventory(withdrawal),
      f.runReceipt(),
      f.adjustSupplyInventory(form({ quantity: "1" })),
    ]);
    if (!mode.ok) {
      assert.match(mode.error, /changed/i);
      assert.equal((await f.saveSupplyStockPreferences(await settings(f))).ok, true);
    }
    const confirmed = taken.ok ? taken : await f.takeSupplyInventory(withdrawal);
    assert.equal(confirmed.email, "none");
    assert.equal((await f.takeSupplyInventory(withdrawal)).ok, false);
    const restocked = Number(restock.ok);
    assert.deepEqual(await balances(f.db), {
      stock: (3000 + receipt.recorded * 200 + restocked * 1000).toFixed(6),
      events: receipt.recorded + restocked,
      movements: 1 + restocked,
    });
  } finally {
    await f.db.close();
  }
});

test("inventory reporting keeps usage separately and excludes it from valuation", async () => {
  const scope = { id: { in: ["flour", "veg"] } };
  const range = { start: new Date("2026-12-28"), end: new Date("2026-12-29") };
  const tx = {
    inventorySupply: {
      findMany: async ({ where }) => {
        assert.equal(where.trackStock, true);
        assert.equal(where.isActive, true);
        assert.equal(where.id, scope.id);
        return [
          {
            id: "flour",
            name: "Flour",
            stockQty: new Prisma.Decimal(3000),
            standardUnitCost: new Prisma.Decimal(0.01),
            quantityCoverage: "COMPLETE",
          },
        ];
      },
    },
    stockEvent: { groupBy: async () => [] },
    inventoryCountSession: { count: async () => 0 },
    inventoryMovement: {
      groupBy: async ({ where }) => {
        assert.equal(where.affectsStock, false);
        assert.equal(where.supply.is, scope);
        return [
          {
            supplyId: "veg",
            itemName: "Khudaar (kg)",
            canonicalUnit: "GRAM",
            reason: "TAKEN",
            _count: 1,
            _sum: { delta: new Prisma.Decimal(-2000) },
          },
        ];
      },
    },
    auditLog: {
      findMany: async () => [],
      count: async ({ where }) => {
        assert.equal(where.AND[1].OR[0].previousValue.equals, false);
        return 1;
      },
    },
  };
  const reports = load("src/lib/reports/services/advanced-report-service.ts", {
    "@prisma/client": client,
    "@/lib/prisma": { prisma: { $transaction: (fn) => fn(tx) } },
    "@/lib/inventory/cafeteria-context": {
      inventoryCafeteriaScope: async () => ({ supplies: scope, cafeteriaId: "cafe-a" }),
    },
    "@/lib/reports/services/sales-report-service": {},
  });
  const report = await reports.getInventoryReport(range, "staff");
  assert.equal(report.valuation, "30.00");
  assert.equal(report.supplies.length, 1);
  assert.equal(report.movements.length, 0);
  assert.equal(report.usageOnly[0].quantityTaken, "2000");
  assert.equal(report.coverage.complete, false);
});
