import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { PGlite } from "@electric-sql/pglite";
import { Prisma } from "@prisma/client";
import * as calendar from "../../src/lib/reports/reporting-calendar";

function load<T>(path: string, dependencies: Record<string, unknown>): T {
  const source = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, {
    exports,
    require: (name: string) => {
      assert.ok(name in dependencies, `Missing dependency ${name}`);
      return dependencies[name];
    },
    Date,
    Set,
  });
  return exports as T;
}

const routePath = "src/app/api/staff/customer-order-notifications/route.ts";

test("payment-review SQL counts the same live queues, excludes assigned receipts, and keeps auth gating", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TYPE "CustomerCheckoutStatus" AS ENUM ('REVIEW', 'NEEDS_HELP', 'PENDING', 'PAID');
      CREATE TYPE "MobileMoneyReceiptStatus" AS ENUM ('AVAILABLE', 'NEEDS_REVIEW', 'PROCESSED');
      CREATE TYPE "MobileMoneyDirection" AS ENUM ('INCOMING', 'OUTGOING', 'UNKNOWN');
      CREATE TABLE "CustomerCheckout" (id text PRIMARY KEY, status "CustomerCheckoutStatus" NOT NULL);
      CREATE TABLE "MobileMoneyReceipt" (
        id text PRIMARY KEY, status "MobileMoneyReceiptStatus" NOT NULL,
        direction "MobileMoneyDirection" NOT NULL, "assignedPaymentRequestId" text
      );
      INSERT INTO "CustomerCheckout" VALUES ('review', 'REVIEW'), ('help', 'NEEDS_HELP'), ('pending', 'PENDING'), ('paid', 'PAID');
      INSERT INTO "MobileMoneyReceipt" VALUES
        ('eligible', 'AVAILABLE', 'INCOMING', NULL),
        ('assigned', 'AVAILABLE', 'INCOMING', 'payer'),
        ('outgoing', 'AVAILABLE', 'OUTGOING', NULL),
        ('review', 'NEEDS_REVIEW', 'UNKNOWN', NULL),
        ('review-assigned', 'NEEDS_REVIEW', 'OUTGOING', 'payer'),
        ('processed', 'PROCESSED', 'INCOMING', NULL);
    `);
    let user: { id: string; role: string; isActive: boolean } | null = null;
    let reads = 0;
    const route = load<{ GET(): Promise<Response> }>(routePath, {
      "next/server": { NextResponse: { json: Response.json } },
      "@/lib/auth/current-user": { getCurrentUser: async () => user },
      "@/lib/prisma": {
        prisma: {
          $queryRaw: async (sql: TemplateStringsArray, ...values: unknown[]) => {
            reads++;
            assert.equal(values.length, 0);
            return (await db.query(sql.join(""))).rows;
          },
        },
      },
    });
    assert.equal((await route.GET()).status, 403);
    user = { id: "customer", role: "CUSTOMER", isActive: true };
    assert.equal((await route.GET()).status, 403);
    user = { id: "manager", role: "MANAGER", isActive: false };
    assert.equal((await route.GET()).status, 403);
    assert.equal(reads, 0);
    user.isActive = true;
    const response = await route.GET();
    assert.deepEqual(await response.json(), {
      notifications: [],
      paymentReview: { checkouts: 2, receipts: 3 },
    });
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    assert.equal(reads, 1);
    await db.exec(
      `UPDATE "CustomerCheckout" SET status = 'PAID'; UPDATE "MobileMoneyReceipt" SET status = 'PROCESSED';`,
    );
    user.role = "ADMIN";
    assert.deepEqual(await (await route.GET()).json(), {
      notifications: [],
      paymentReview: { checkouts: 0, receipts: 0 },
    });
    assert.equal(reads, 2);
  } finally {
    await db.close();
  }
});

test("staff notifications skip empty order lookups and retain undelivered order filtering", async () => {
  let notifications: { id: string; relatedEntityId: string | null }[] = [];
  let reads = 0;
  const route = load<{ GET(): Promise<Response> }>(routePath, {
    "next/server": { NextResponse: { json: Response.json } },
    "@/lib/auth/current-user": {
      getCurrentUser: async () => ({ id: "waiter", role: "WAITER", isActive: true }),
    },
    "@/lib/prisma": {
      prisma: {
        auditLog: { findMany: async () => notifications },
        order: {
          findMany: async (args: {
            where: {
              id: { in: string[] };
              kitchenTicketState: { is: { pickupStatus: { not: string } } };
            };
          }) => {
            reads++;
            assert.deepEqual(Array.from(args.where.id.in), ["open", "delivered"]);
            assert.equal(args.where.kitchenTicketState.is.pickupStatus.not, "DELIVERED");
            return [{ id: "open" }];
          },
        },
      },
    },
  });
  assert.deepEqual(await (await route.GET()).json(), { notifications: [] });
  notifications = [{ id: "orphan", relatedEntityId: null }];
  assert.deepEqual(await (await route.GET()).json(), { notifications: [] });
  assert.equal(reads, 0);
  notifications.push(
    { id: "active", relatedEntityId: "open" },
    { id: "done", relatedEntityId: "delivered" },
  );
  assert.deepEqual(await (await route.GET()).json(), { notifications: [notifications[1]] });
  assert.equal(reads, 1);
});

test("one live order query preserves both dashboard windows at Nairobi day and week boundaries", async () => {
  for (const date of [
    "2026-01-01",
    "2026-03-01",
    "2026-12-11",
    "2026-12-12",
    "2026-12-31",
    "2027-01-01",
  ]) {
    for (const time of ["00:00:00", "04:59:59", "05:00:00", "06:59:59", "07:00:00", "23:59:59"]) {
      const now = new Date(`${date}T${time}+03:00`);
      const today = calendar.getBusinessDayRange(now);
      const week = calendar.getReportingWeekRange(now);
      assert.ok(week.start <= today.start && week.end >= today.end);
      const times = [
        week.start.getTime() - 1,
        week.start.getTime(),
        today.start.getTime() - 1,
        today.start.getTime(),
        today.end.getTime() - 1,
        today.end.getTime(),
        week.end.getTime() - 1,
        week.end.getTime(),
      ];
      const seed = times.map((value, index) => ({
        id: String(index),
        createdAt: new Date(value),
        status: index % 2 ? "PAID" : "OPEN",
        total: new Prisma.Decimal("0.10"),
      }));
      let reads = 0;
      const { getAdminOrderWindows } = load<{
        getAdminOrderWindows(
          now: Date,
        ): Promise<{ todayOrders: typeof seed; weekOrders: typeof seed }>;
      }>("src/lib/admin/admin-order-windows.ts", {
        "@/lib/reports/reporting-calendar": calendar,
        "@/lib/prisma": {
          prisma: {
            order: {
              findMany: async (args: { where: { createdAt: { gte: Date; lt: Date } } }) => {
                reads++;
                return seed.filter(
                  (row) =>
                    row.createdAt >= args.where.createdAt.gte &&
                    row.createdAt < args.where.createdAt.lt,
                );
              },
            },
          },
        },
      });
      const result = await getAdminOrderWindows(now);
      assert.deepEqual(
        Array.from(result.weekOrders),
        seed.filter((row) => row.createdAt >= week.start && row.createdAt < week.end),
      );
      assert.deepEqual(
        Array.from(result.todayOrders),
        seed.filter((row) => row.createdAt >= today.start && row.createdAt < today.end),
      );
      assert.equal(reads, 1);
      assert.ok(result.todayOrders.every((row) => seed.includes(row)));
    }
  }
});
