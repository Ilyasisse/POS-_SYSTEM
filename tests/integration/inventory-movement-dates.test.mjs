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
    Buffer,
    Error,
    process,
    console: { error() {} },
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
const purchases = load("src/lib/supplies/supply-purchases.ts", { "@prisma/client": client });
const dates = load("src/lib/inventory/movement-date.ts", {
  "@/lib/supplies/supply-purchases": purchases,
});
const history = load("src/lib/inventory/withdrawal-history.ts", {
  "@prisma/client": client,
  "@/lib/supplies/supply-purchases": purchases,
  "./movement-date": dates,
  "./supply-units": units,
});
const context = load("src/lib/inventory/cafeteria-context.ts");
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
  stations = ["CABITAAN"],
  withHistory = false,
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
    CREATE TABLE "AuditLog" (id text PRIMARY KEY, "actorUserId" text, action text, "entityType" text,
      "entityId" text, reason text, "previousValue" jsonb, "newValue" jsonb,
      "cafeteriaId" text NOT NULL DEFAULT nullif(current_setting('app.cafeteria_id', true), ''));
    INSERT INTO "Staff" VALUES ('staff', 'cafe-a'), ('other-staff', 'cafe-b');
    INSERT INTO "InventorySupply" VALUES
      ('flour', 'Flour', 'kg', 3000, 1000, true, 'GRAM', 'COMPLETE', 0.01, 'OK', 'cafe-a', now()),
      ('other', 'Other flour', 'kg', 3000, 1000, true, 'GRAM', 'COMPLETE', 0.01, 'OK', 'cafe-b', now());
    INSERT INTO "InventoryMovement" (id, "cafeteriaId", "createdAt") VALUES ('legacy', 'cafe-a', '2026-01-01');
  `);
  await db.exec(migration);
  await db.exec(migration); // Backfill must be safe to rerun.
  if (withHistory) {
    await db.exec(
      readFileSync(
        "prisma/migrations/20261220090000_add_inventory_supply_photo/migration.sql",
        "utf8",
      ),
    );
  }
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
      if (where.stockQty?.gte !== undefined)
        conditions.push(`"stockQty" >= $${values.push(value(where.stockQty.gte))}`);
      const result = await conn.query(
        `UPDATE "InventorySupply" SET ${assignments.join(",")} WHERE ${conditions.join(" AND ")} RETURNING id`,
        values,
      );
      return { count: result.rows.length };
    };
    return {
      $queryRaw: async (strings, ...params) => {
        const query = Prisma.sql(strings, ...params);
        const { rows } = await conn.query(query.text, query.values.map(value));
        for (const row of rows) {
          if (row.delta != null) row.delta = new Prisma.Decimal(row.delta);
        }
        return rows;
      },
      inventorySupply: {
        create: insert("InventorySupply"),
        findUnique: find,
        findUniqueOrThrow: find,
        update,
        updateMany: update,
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
  const ledger = load("src/lib/inventory/stock-ledger.ts", {
    "@prisma/client": client,
    "@/lib/prisma": { prisma },
    "@/lib/inventory/inventory-domain": domain,
  });
  const inventory = load("src/lib/inventory/inventory.ts", {
    "@prisma/client": client,
    resend: {},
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
      requirePermission: async (permission, scope) => {
        const user = { id: actorId, role: actorRole };
        if (
          !permissions.hasPermission(user, permission) ||
          (scope?.stations && !scope.stations.some((station) => stations.includes(station)))
        )
          throw new Error("Unauthorized");
        return user;
      },
    },
    "@/lib/inventory/inventory": {
      ...inventory,
      sendInventoryAlerts: async () => {
        if (failEmail) throw new Error("forced email failure");
        return { attempted: 0 };
      },
    },
    "@/lib/inventory/supply-units": units,
    "@/lib/inventory/inventory-domain": domain,
    "@/lib/inventory/movement-date": dates,
    "@/lib/inventory/withdrawal-history": history,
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
    firstHistoryPage: (date) =>
      prisma.$transaction(async (tx) => {
        const cafeteriaId = await context.configureSupplyCreationCafeteria(tx, actorId);
        return history.readWithdrawalHistory(tx, cafeteriaId, date);
      }),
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

const historyDate = "2026-11-18";

async function seedWithdrawals(db, count, date = historyDate) {
  await db.query(
    `INSERT INTO "InventoryMovement"
       (id, "supplyId", "itemName", "itemType", delta, reason, "occurredAt", "createdAt", "cafeteriaId")
     SELECT 'withdrawal-' || lpad(n::text, 2, '0'), 'flour', 'Flour (kg)', 'Supply', -1000,
            'TAKEN', $2::date + interval '9 hours', $2::date + interval '10 hours', 'cafe-a'
     FROM generate_series(1, $1::integer) n`,
    [count, date],
  );
}

test("withdrawal history pages are bounded, complete and ordered by ID when timestamps tie", async (t) => {
  const f = await fixture({ withHistory: true });
  t.after(() => f.db.close());
  for (const total of [0, 1, 11, 12, 13, 24, 25, 35]) {
    await t.test(`${total} matching records`, async () => {
      await f.db.exec(`DELETE FROM "InventoryMovement" WHERE id LIKE 'withdrawal-%'`);
      await seedWithdrawals(f.db, total);
      f.setActor("staff", total === 35 ? "MANAGER" : "ADMIN");
      let page = await f.firstHistoryPage(historyDate);
      const seen = [];
      do {
        assert.equal(page.totalCount, total);
        assert.equal(page.movements.length, Math.min(12, total - seen.length));
        seen.push(...page.movements.map(({ id }) => id));
        assert.equal(page.hasMore, seen.length < total);
        if (!page.hasMore) {
          assert.equal(page.nextCursor, null);
          break;
        }
        assert.ok(page.nextCursor);
        const result = await f.getInventoryWithdrawalPage(historyDate, page.nextCursor);
        assert.equal(result.ok, true, result.error);
        page = result.page;
      } while (seen.length < total);
      assert.deepEqual(
        seen,
        Array.from(
          { length: total },
          (_, index) => "withdrawal-" + String(total - index).padStart(2, "0"),
        ),
      );
    });
  }
});

test("withdrawal pages honor cafeteria ownership, date boundaries and movement filters", async (t) => {
  const f = await fixture({ withHistory: true });
  t.after(() => f.db.close());
  await seedWithdrawals(f.db, 13);
  await f.db.exec(`
    INSERT INTO "InventoryMovement"
      (id, "supplyId", "itemName", "itemType", delta, reason, "occurredAt", "cafeteriaId")
    VALUES
      ('midnight', NULL, 'Legacy flour', 'Supply', -1, 'TAKEN', '2026-11-17 21:00:00', 'cafe-a'),
      ('before', NULL, 'Flour', 'Supply', -1, 'TAKEN', '2026-11-17 20:59:59.999', 'cafe-a'),
      ('next', NULL, 'Flour', 'Supply', -1, 'TAKEN', '2026-11-18 21:00:00', 'cafe-a'),
      ('other-linked', 'other', 'Flour', 'Supply', -1, 'TAKEN', '2026-11-18 09:00', 'cafe-a'),
      ('other-unlinked', NULL, 'Flour', 'Supply', -1, 'TAKEN', '2026-11-18 09:00', 'cafe-b'),
      ('restock', 'flour', 'Flour', 'Supply', -1, 'RESTOCK', '2026-11-18 09:00', 'cafe-a'),
      ('positive', 'flour', 'Flour', 'Supply', 1, 'TAKEN', '2026-11-18 09:00', 'cafe-a'),
      ('product', NULL, 'Flour', 'Product', -1, 'TAKEN', '2026-11-18 09:00', 'cafe-a');
  `);
  const first = await f.firstHistoryPage(historyDate);
  assert.equal(first.totalCount, 14);
  const result = await f.getInventoryWithdrawalPage(historyDate, first.nextCursor);
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(
    Array.from(result.page.movements, ({ id }) => id),
    ["withdrawal-01", "midnight"],
  );
  assert.equal(result.page.totalCount, 14);
  assert.equal(result.page.hasMore, false);

  f.setActor("other-staff");
  const other = await f.getInventoryWithdrawalPage(historyDate, first.nextCursor);
  assert.equal(other.ok, true, other.error);
  assert.equal(other.page.totalCount, 2);
  assert.ok(Array.from(other.page.movements).every(({ id }) => id.startsWith("other-")));
});

test("direct history action validates permission, station, date and cursor", async (t) => {
  const stations = ["CABITAAN"];
  const f = await fixture({ stations, withHistory: true });
  t.after(() => f.db.close());
  await seedWithdrawals(f.db, 13);
  const { nextCursor } = await f.firstHistoryPage(historyDate);
  for (const cursor of ["", "invalid", "a".repeat(4097), null, 12]) {
    const result = await f.getInventoryWithdrawalPage(historyDate, cursor);
    assert.equal(result.ok, false);
    assert.equal(result.retryable, false);
  }
  const malformedTuple = Buffer.from(
    JSON.stringify([historyDate, "invalid", "invalid", "id"]),
  ).toString("base64url");
  assert.equal((await f.getInventoryWithdrawalPage(historyDate, malformedTuple)).ok, false);
  assert.equal((await f.getInventoryWithdrawalPage("2026-11-17", nextCursor)).ok, false);
  assert.equal((await f.getInventoryWithdrawalPage("2026-02-30", nextCursor)).ok, false);

  f.setActor("staff", "Cabitaan");
  assert.equal((await f.getInventoryWithdrawalPage(historyDate, nextCursor)).ok, false);

  const today = purchases.getTodaySupplyDateKey();
  await f.db.exec(`DELETE FROM "InventoryMovement" WHERE id LIKE 'withdrawal-%'`);
  await seedWithdrawals(f.db, 13, today);
  const todayPage = await f.firstHistoryPage(today);
  assert.equal((await f.getInventoryWithdrawalPage(today, todayPage.nextCursor)).ok, true);

  f.setActor("missing", "ADMIN");
  assert.equal((await f.getInventoryWithdrawalPage(today, todayPage.nextCursor)).ok, false);
  f.setActor("staff", "COOK");
  await assert.rejects(f.getInventoryWithdrawalPage(today, todayPage.nextCursor), /Unauthorized/);
  f.setActor("staff", "ADMIN");
  stations.length = 0;
  await assert.rejects(f.getInventoryWithdrawalPage(today, todayPage.nextCursor), /Unauthorized/);
});

test("a new withdrawal updates the total without moving the next page boundary", async (t) => {
  const f = await fixture({ withHistory: true });
  t.after(() => f.db.close());
  await seedWithdrawals(f.db, 13);
  const first = await f.firstHistoryPage(historyDate);
  const movementId = "00000000-0000-4000-8000-000000000035";
  const withdrawal = await f.takeSupplyInventory(form({ movementDate: historyDate, movementId }));
  assert.equal(withdrawal.ok, true, withdrawal.error);

  const next = await f.getInventoryWithdrawalPage(historyDate, first.nextCursor);
  assert.equal(next.ok, true, next.error);
  assert.equal(next.page.totalCount, 14);
  assert.deepEqual(
    Array.from(next.page.movements, ({ id }) => id),
    ["withdrawal-01"],
  );

  const refreshed = await f.firstHistoryPage(historyDate);
  assert.equal(refreshed.totalCount, 14);
  assert.equal(refreshed.movements.length, 12);
  assert.equal(refreshed.movements[0].id, movementId);
});
