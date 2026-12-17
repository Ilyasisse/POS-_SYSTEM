import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("V1 migration preserves legacy/customer assignments and constrains direct receipt assignments", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE "Order" ("id" TEXT PRIMARY KEY, "cashierId" TEXT, "status" TEXT, "createdAt" TIMESTAMP, "tableId" TEXT, "tableCheckId" TEXT, "type" TEXT);
      CREATE TABLE "MobileMoneyReceipt" ("id" TEXT PRIMARY KEY, "status" TEXT, "assignedPaymentRequestId" TEXT, "assignedByUserId" TEXT, "assignedAt" TIMESTAMP);
      INSERT INTO "Order" ("id", "type") VALUES ('legacy', 'DINE_IN');
      INSERT INTO "MobileMoneyReceipt" VALUES ('table', 'ASSIGNED', 'request', 'cashier', CURRENT_TIMESTAMP), ('customer', 'ASSIGNED', NULL, NULL, CURRENT_TIMESTAMP);
    `);
    await db.exec(
      await readFile(
        new URL(
          "../../prisma/migrations/20260920163000_customer_checkout_receipt_assignments/migration.sql",
          import.meta.url,
        ),
        "utf8",
      ).then((sql) =>
        sql.replace(
          'DROP CONSTRAINT "MobileMoneyReceipt_assignment_check"',
          'DROP CONSTRAINT IF EXISTS "MobileMoneyReceipt_assignment_check"',
        ),
      ),
    );
    await db.exec(
      await readFile(
        new URL("../../prisma/migrations/20261215090000_cashier_v1/migration.sql", import.meta.url),
        "utf8",
      ),
    );
    assert.equal(
      (await db.query('SELECT "isCashierV1" FROM "Order" WHERE "id" = \'legacy\'')).rows[0]
        .isCashierV1,
      false,
    );
    await db.exec(`INSERT INTO "Order" ("id", "cashierId", "type", "isCashierV1", "v1SubmissionKey", "v1SubmissionHash") VALUES ('v1', 'cashier', 'DINE_IN', true, 'key', 'hash');
      INSERT INTO "MobileMoneyReceipt" ("id", "status", "assignedOrderId", "assignedByUserId", "assignedAt") VALUES ('v1-receipt', 'ASSIGNED', 'v1', 'manager', CURRENT_TIMESTAMP);`);
    assert.equal(
      (await db.query('SELECT COUNT(*)::int AS count FROM "MobileMoneyReceipt"')).rows[0].count,
      3,
    );
    await assert.rejects(
      db.exec(
        `INSERT INTO "Order" ("id", "type", "isCashierV1") VALUES ('invalid-v1', 'DINE_IN', true)`,
      ),
    );
    await assert.rejects(
      db.exec(
        `INSERT INTO "MobileMoneyReceipt" ("id", "status", "assignedOrderId") VALUES ('unclaimed', 'AVAILABLE', 'v1')`,
      ),
    );
    await assert.rejects(
      db.exec(
        `INSERT INTO "MobileMoneyReceipt" ("id", "status", "assignedOrderId", "assignedPaymentRequestId", "assignedByUserId", "assignedAt") VALUES ('both', 'ASSIGNED', 'v1', 'request', 'cashier', CURRENT_TIMESTAMP)`,
      ),
    );
    await assert.rejects(
      db.exec(
        `INSERT INTO "MobileMoneyReceipt" ("id", "status", "assignedOrderId", "assignedByUserId", "assignedAt") VALUES ('twice', 'ASSIGNED', 'v1', 'cashier', CURRENT_TIMESTAMP)`,
      ),
    );
  } finally {
    await db.close();
  }
});
