import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { Prisma } from "@prisma/client";
import { PGlite } from "@electric-sql/pglite";

const schema = readdirSync("prisma/models")
  .filter((name) => name.endsWith(".prisma"))
  .map((name) => readFileSync("prisma/models/" + name, "utf8"))
  .join("\n");
const frozen = [...schema.matchAll(/^model (\w+) \{\n[\s\S]*?^}/gm)]
  .filter((match) => /@@ignore/.test(match[0]))
  .map((match) => match[1]);
const freeze = readFileSync("ops/supabase/freeze-inventory-features.sql", "utf8");
const thaw = readFileSync("ops/supabase/thaw-inventory-features.sql", "utf8");
test("frozen model guards preserve data and reject writes/truncate; thaw restores writes", async () => {
  assert.equal(frozen.length, 26);
  assert.ok(frozen.includes("Supplier"));
  for (const model of ["InventorySupply", "InventoryMovement", "StockEvent"]) {
    assert.ok(!frozen.includes(model));
  }
  const db = new PGlite();
  try {
    for (const model of frozen)
      await db.exec(
        'CREATE TABLE "' +
          model +
          '" (id integer PRIMARY KEY); INSERT INTO "' +
          model +
          '" VALUES (1);',
      );
    await db.exec('CREATE TABLE "InventorySupply" (id integer);');
    await db.exec(freeze);
    for (const model of frozen) {
      for (const sql of [
        'INSERT INTO "' + model + '" VALUES (2)',
        'UPDATE "' + model + '" SET id = 2',
        'DELETE FROM "' + model + '"',
        'TRUNCATE "' + model + '"',
      ])
        await assert.rejects(db.exec(sql), /Feature paused/);
      assert.equal((await db.query('SELECT id FROM "' + model + '"')).rows[0].id, 1);
    }
    await db.exec('INSERT INTO "InventorySupply" VALUES (1)');
    await db.exec(thaw);
    await db.exec('INSERT INTO "Supplier" VALUES (2)');
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "Supplier"')).rows[0].n, 2);
  } finally {
    await db.close();
  }
});

function load(path, deps = {}) {
  const exports = {};
  const js = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(js, {
    exports,
    require(name) {
      if (name === "server-only") return {};
      if (!(name in deps)) throw new Error("Missing dependency: " + name);
      return deps[name];
    },
  });
  return exports;
}

test("historical cash query preserves funding, invoice labels, unpaid installment and tenant separation", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE "DailyCashDay" (id text PRIMARY KEY, "cafeteriaId" text);
      CREATE TABLE "Supplier" (id text PRIMARY KEY, name text, "cafeteriaId" text);
      CREATE TABLE "SupplierInvoice" (id text PRIMARY KEY, "invoiceNumber" int, status text, "cafeteriaId" text);
      CREATE TABLE "SupplierBill" (id text PRIMARY KEY, "supplierId" text, "invoiceId" text, "dueDate" date, "totalAmount" numeric, "paidAmount" numeric, status text, "cafeteriaId" text);
      CREATE TABLE "SupplierInvoiceInstallment" (id text, "billId" text, "dueDate" date, sequence int, amount numeric, "paidAmount" numeric, status text, "cafeteriaId" text);
      CREATE TABLE "SupplierPayment" (id text PRIMARY KEY, "supplierId" text, "paidAt" timestamp, "cafeteriaId" text);
      CREATE TABLE "SupplierPaymentAllocation" ("supplierPaymentId" text, "billId" text, "cafeteriaId" text);
      CREATE TABLE "DailyCashSupplierPayment" (id text, "dailyCashDayId" text, "supplierPaymentId" text, amount numeric, "revenueFunded" numeric, "savingsFunded" numeric, "createdAt" timestamp, "cafeteriaId" text);
      INSERT INTO "DailyCashDay" VALUES ('day-a','a'),('day-b','b');
      INSERT INTO "Supplier" VALUES ('s-a','Supplier A','a'),('s-b','Supplier B','b');
      INSERT INTO "SupplierInvoice" VALUES ('i-a',12,'FINALIZED','a'),('i-b',13,'FINALIZED','b');
      INSERT INTO "SupplierBill" VALUES ('bill-a','s-a','i-a','2026-12-31',100,30,'PARTIAL','a'),('bill-b','s-b','i-b','2026-12-31',100,0,'UNPAID','b');
      INSERT INTO "SupplierInvoiceInstallment" VALUES ('paid','bill-a','2026-12-29',1,20,20,'PAID','a'),('next','bill-a','2026-12-30',2,30,10,'PARTIAL','a');
      INSERT INTO "SupplierPayment" VALUES ('payment','s-a','2026-12-30','a');
      INSERT INTO "SupplierPaymentAllocation" VALUES ('payment','bill-a','a');
      INSERT INTO "DailyCashSupplierPayment" VALUES ('link','day-a','payment',30,25,5,'2026-12-30','a');
    `);
    const service = load("src/lib/daily-cash/frozen-supplier-history.ts", {
      "@/lib/suppliers/invoice-number": load("src/lib/suppliers/invoice-number.ts"),
    });
    const tx = {
      $queryRaw: async (strings, ...values) => {
        const sql = strings.reduce(
          (result, part, index) => result + part + (index < values.length ? "$" + (index + 1) : ""),
          "",
        );
        return (await db.query(sql, values)).rows;
      },
    };
    const payments = await service.readFrozenSupplierPayments(tx, "day-a");
    assert.equal(payments.length, 1);
    assert.equal(Number(payments[0].revenueFunded), 25);
    assert.equal(Number(payments[0].savingsFunded), 5);
    assert.equal(payments[0].invoiceNumbers[0], 12);
    const obligations = await service.readFrozenSupplierObligations(tx, "day-a");
    assert.equal(obligations.length, 1);
    assert.equal(obligations[0].invoiceNumber, "INV-000012");
    assert.equal(obligations[0].installmentId, "next");
    assert.equal(obligations[0].amount, 20);
    assert.equal((await service.readFrozenSupplierPayments(tx, "day-b")).length, 0);
    assert.equal((await service.readFrozenSupplierObligations(tx, "day-b"))[0].billId, "bill-b");
  } finally {
    await db.close();
  }
});

test("generated client excludes frozen delegates and relations", () => {
  const actual = Prisma.dmmf.datamodel.models;
  for (const name of frozen)
    assert.equal(
      actual.some((model) => model.name === name),
      false,
      name,
    );
  for (const name of ["InventorySupply", "InventoryMovement", "Product", "StockEvent"])
    assert.ok(actual.some((model) => model.name === name));
  assert.ok(
    !actual
      .find((model) => model.name === "Product")
      .fields.some((field) => field.name === "recipeVersions"),
  );
});
