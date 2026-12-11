import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { executeWithSupplierOrderSchedulerLease } from "../../src/lib/supplier-orders/scheduler-lease";

function loadModule(
  path: string,
  dependencies: Record<string, unknown>,
  globals: Record<string, unknown> = {},
  extraSource = "",
): Record<string, unknown> {
  const source = readFileSync(path, "utf8") + extraSource;
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(output, {
    exports,
    require: (name: string) => {
      assert.ok(name in dependencies, `Missing test dependency: ${name}`);
      return dependencies[name];
    },
    ...globals,
  });
  return exports;
}

function countFixture() {
  let now = 0;
  let allowed = true;
  let fail = false;
  let reads = 0;
  let reportStart: (() => void) | undefined;
  const started = new Promise<void>((resolve) => {
    reportStart = resolve;
  });
  let authorizations = 0;
  let finish: (() => void) | undefined;
  let gate: Promise<void> | undefined;
  const prisma = Object.fromEntries(
    ["category", "product", "modifier", "modifierGroup", "staff", "table"].map((name, i) => [
      name,
      {
        count: async () => {
          reads++;
          reportStart?.();
          await gate;
          if (fail) throw new Error("database unavailable");
          return i + 1;
        },
      },
    ]),
  );
  const loaded = loadModule(
    "src/lib/admin/admin-catalog-counts.ts",
    {
      "@/lib/prisma": { prisma },
      "@/lib/auth/permissions": { PERMISSIONS: { ADMIN_ACCESS: "admin" } },
      "@/lib/auth/require-permission": {
        requirePermission: async () => {
          authorizations++;
          if (!allowed) throw new Error("Unauthorized");
        },
      },
    },
    { Date: { now: () => now } },
  );
  return {
    load: loaded.getAdminCatalogCounts as () => Promise<Record<string, number>>,
    started,
    state: () => ({ reads, authorizations }),
    advance: (ms: number) => {
      now += ms;
    },
    deny: () => {
      allowed = false;
    },
    fail: (value: boolean) => {
      fail = value;
    },
    pause: () => {
      gate = new Promise<void>((resolve) => {
        finish = resolve;
      });
    },
    resume: () => {
      finish?.();
      gate = undefined;
    },
  };
}

test("shared admin totals reuse six counts and coalesce concurrent refreshes", async () => {
  const f = countFixture();
  f.pause();
  const requests = Array.from({ length: 20 }, () => f.load());
  await f.started;
  assert.equal(f.state().reads, 6);
  f.resume();
  const results = await Promise.all(requests);
  assert.equal(results[0].categories, 1);
  assert.equal(results[0].tables, 6);
  assert.ok(results.every((result) => result === results[0]));
  assert.ok(Object.isFrozen(results[0]));
  f.advance(29_999);
  await f.load();
  assert.equal(f.state().reads, 6);
  f.advance(1);
  await Promise.all([f.load(), f.load()]);
  assert.equal(f.state().reads, 12);
  assert.equal(f.state().authorizations, 23);
});

test("authorization is required even for a warm cache", async () => {
  const f = countFixture();
  f.deny();
  await assert.rejects(f.load(), /Unauthorized/);
  assert.equal(f.state().reads, 0);
  const warm = countFixture();
  await warm.load();
  warm.deny();
  await assert.rejects(warm.load(), /Unauthorized/);
  assert.equal(warm.state().reads, 6);
});

test("failed initial loads and expired refreshes are retried without stale fallback", async () => {
  const f = countFixture();
  f.fail(true);
  await assert.rejects(f.load(), /database unavailable/);
  f.fail(false);
  await f.load();
  assert.equal(f.state().reads, 12);
  f.advance(30_000);
  f.fail(true);
  await assert.rejects(f.load(), /database unavailable/);
  f.fail(false);
  await f.load();
  assert.equal(f.state().reads, 24);
});

test("admin cache expiry starts when a slow refresh completes", async () => {
  const f = countFixture();
  f.pause();
  const request = f.load();
  await f.started;
  f.advance(60_000);
  f.resume();
  await request;
  f.advance(29_999);
  await f.load();
  assert.equal(f.state().reads, 6);
});

function dueRunFixture(options: { empty?: boolean; claimed?: boolean } = {}) {
  const events: string[] = [];
  const now = new Date("2026-12-10T09:00:00Z");
  let sequence: number | undefined;
  const tx = {
    supplierOrderSchedule: {
      updateMany: async () => {
        events.push("claim");
        return { count: options.claimed === false ? 0 : 1 };
      },
    },
    supplierOrderRun: {
      count: async (args: { where: { scheduleId: string } }) => {
        assert.equal(args.where.scheduleId, "schedule");
        events.push("count");
        return 7;
      },
      create: async (args: { data: { sequence: number; scheduleId: string } }) => {
        events.push("create");
        sequence = args.data.sequence;
        assert.equal(args.data.scheduleId, "schedule");
      },
    },
  };
  const prisma = {
    supplierOrderSchedule: {
      findMany: async (args: { include: Record<string, unknown> }) => {
        assert.equal(args.include._count, undefined);
        return options.empty
          ? []
          : [
              {
                id: "schedule",
                nextInviteAt: now,
                nextSupplierSendAt: now,
                recurrenceUnit: null,
                timeZone: "Africa/Nairobi",
                reminderIntervalMinutes: 60,
                deliveryLeadDays: 1,
                supplier: {
                  id: "supplier",
                  name: "Supplier",
                  phone: "+252612345678",
                  isActive: true,
                },
                recipients: [
                  {
                    user: {
                      id: "staff",
                      fullName: "Staff",
                      phoneNumber: "+252612345678",
                      isActive: true,
                    },
                  },
                ],
              },
            ];
      },
    },
    $transaction: async (
      fn: (client: typeof tx) => Promise<boolean>,
      options: { isolationLevel: string },
    ) => {
      assert.equal(options.isolationLevel, "Serializable");
      return fn(tx);
    },
  };
  const loaded = loadModule(
    "src/lib/supplier-orders/service.ts",
    {
      "node:crypto": { randomUUID: () => "id" },
      "@prisma/client": { Prisma: { TransactionIsolationLevel: { Serializable: "Serializable" } } },
      "@/lib/prisma": { prisma },
      "@/lib/suppliers/purchase-orders": {},
      "./pdf-access": {},
      "./purchase-order-pdf": {},
      "./purchase-order-pdf-snapshot": {},
      "./whatsapp": {},
      "./scheduling": {
        normalizeE164Phone: (value: string) => value,
        deriveRecipientToken: () => "token",
        hashRecipientToken: () => "hash",
      },
    },
    { process: { env: { SUPPLIER_ORDER_LINK_SECRET: "test" } } },
    "\nexport { createDueRuns };\n",
  );
  return {
    run: () => (loaded.createDueRuns as (date: Date) => Promise<number>)(now),
    events,
    sequence: () => sequence,
  };
}

test("supplier run sequence is counted only after a successful transactional claim", async () => {
  const f = dueRunFixture();
  assert.equal(await f.run(), 1);
  assert.deepEqual(f.events, ["claim", "count", "create"]);
  assert.equal(f.sequence(), 8);
});

test("empty scheduler scans and lost claims do not count or create runs", async () => {
  const empty = dueRunFixture({ empty: true });
  assert.equal(await empty.run(), 0);
  assert.deepEqual(empty.events, []);
  const lost = dueRunFixture({ claimed: false });
  assert.equal(await lost.run(), 0);
  assert.deepEqual(lost.events, ["claim"]);
});

function schedulerFixture(enabled: boolean, acquired = true) {
  const events: string[] = [];
  const loaded = loadModule("src/lib/supplier-orders/scheduler-execution.ts", {
    "@prisma/client": {
      Prisma: { sql: (_strings: TemplateStringsArray, ...values: unknown[]) => values },
    },
    "@/lib/prisma": {
      prisma: {
        $queryRaw: async (values: unknown[]) => {
          events.push("acquire");
          return acquired ? [{ ownerToken: values[1] }] : [];
        },
        schedulerLease: {
          deleteMany: async () => {
            events.push("release");
          },
        },
      },
    },
    "./service": {
      processScheduledSupplierOrders: async () => {
        events.push("process");
        return {
          enabled,
          runsCreated: 0,
          invitations: 0,
          reminders: 0,
          finalized: { created: 0, skipped: 0, failed: 0 },
          supplierMessages: { sent: 0, failed: 0 },
        };
      },
    },
    "./scheduler-lease": { executeWithSupplierOrderSchedulerLease },
    "./whatsapp": { isWhatsAppEnabled: () => enabled },
  });
  return {
    run: loaded.runSupplierOrderScheduler as () => Promise<{
      enabled: boolean;
      alreadyRunning: boolean;
      runsCreated?: number;
    }>,
    events,
  };
}

test("disabled scheduler retains its response and avoids lease database calls", async () => {
  const f = schedulerFixture(false);
  const result = await f.run();
  assert.equal(result.enabled, false);
  assert.equal(result.alreadyRunning, false);
  assert.equal(result.runsCreated, 0);
  assert.deepEqual(f.events, ["process"]);
});

test("enabled scheduler still acquires and releases the lease and skips overlapping work", async () => {
  const f = schedulerFixture(true);
  assert.equal((await f.run()).alreadyRunning, false);
  assert.deepEqual(f.events, ["acquire", "process", "release"]);
  const busy = schedulerFixture(true, false);
  assert.equal((await busy.run()).alreadyRunning, true);
  assert.deepEqual(busy.events, ["acquire"]);
});

test("enabled scheduler uses one preflight read when no supplier work is due", async () => {
  let reads = 0;
  const neverScan = () => {
    throw new Error("scheduler stage should not run without due work");
  };
  const prisma = {
    $queryRaw: async () => {
      reads += 1;
      return [{ hasWork: false }];
    },
    supplierOrderSchedule: { findMany: neverScan },
    supplierOrderRun: { findMany: neverScan },
  };
  const loaded = loadModule("src/lib/supplier-orders/service.ts", {
    "node:crypto": { randomUUID: () => "id" },
    "@prisma/client": {
      Prisma: {
        sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
          strings,
          values,
        }),
        TransactionIsolationLevel: { Serializable: "Serializable" },
      },
    },
    "@/lib/prisma": { prisma },
    "@/lib/suppliers/purchase-orders": {},
    "./pdf-access": {},
    "./purchase-order-pdf": {},
    "./purchase-order-pdf-snapshot": {},
    "./scheduling": {},
    "./whatsapp": { isWhatsAppEnabled: () => true },
  });

  const result = await (
    loaded.processScheduledSupplierOrders as (now: Date) => Promise<{
      enabled: boolean;
      runsCreated: number;
      supplierMessages: { sent: number };
    }>
  )(new Date("2026-12-11T09:00:00Z"));

  assert.equal(reads, 1);
  assert.equal(result.enabled, true);
  assert.equal(result.runsCreated, 0);
  assert.equal(result.supplierMessages.sent, 0);
});

test("cashier table snapshot partitions one matching active-table read", async () => {
  let reads = 0;
  const occupied = { id: "table-2", name: "B", orders: [{ id: "order" }] };
  const available = { id: "table-1", name: "A", orders: [] };
  const loaded = loadModule("src/lib/cashier/cashier-table-snapshot.ts", {
    "@/lib/prisma": {
      prisma: {
        table: {
          findMany: async (args: { where: unknown; include: { orders: { where: unknown } } }) => {
            reads += 1;
            assert.equal(JSON.stringify(args.where), JSON.stringify({ isActive: true }));
            assert.equal(
              JSON.stringify(args.include.orders.where),
              JSON.stringify({ status: "OPEN", type: "DINE_IN" }),
            );
            return [available, occupied];
          },
        },
      },
    },
  });

  const result = await (
    loaded.getCashierTableSnapshot as () => Promise<{
      occupiedTables: Array<typeof occupied>;
      availableTables: Array<{ id: string; name: string }>;
    }>
  )();

  assert.equal(reads, 1);
  assert.equal(JSON.stringify(result.occupiedTables), JSON.stringify([occupied]));
  assert.equal(
    JSON.stringify(result.availableTables),
    JSON.stringify([{ id: "table-1", name: "A" }]),
  );
});

test("gateway status reads only timestamps and preserves freshness and authorization", async () => {
  let role: string | undefined;
  let reads = 0;
  let gateway: { lastHeartbeatAt: Date; lastReceiptAt: Date | null } | null = null;
  const now = Date.parse("2026-12-10T09:00:00Z");
  const loaded = loadModule(
    "src/app/api/payment-gateway/status/route.ts",
    {
      "next/server": { NextResponse: { json: Response.json } },
      "@/lib/prisma": {
        prisma: {
          paymentGatewayStatus: {
            findUnique: async (args: { select: unknown }) => {
              reads++;
              assert.equal(
                JSON.stringify(args.select),
                JSON.stringify({ lastHeartbeatAt: true, lastReceiptAt: true }),
              );
              return gateway;
            },
          },
        },
      },
      "@/lib/payments/payment-receipt-route-auth": {
        currentPaymentReceiptUser: async () => (role ? { role } : null),
      },
      "@/lib/payments/macrodroid-auth": {
        MACRODROID_GATEWAY_ID: "gateway",
        resolveMacrodroidSecret: () => "configured",
      },
    },
    { Date: { now: () => now } },
  );
  const get = loaded.GET as () => Promise<Response>;
  assert.equal((await get()).status, 401);
  role = "WAITER";
  assert.equal((await get()).status, 401);
  assert.equal(reads, 0);
  for (role of ["CASHIER", "MANAGER", "ADMIN"]) {
    gateway = { lastHeartbeatAt: new Date(now - 150_000), lastReceiptAt: null };
    assert.deepEqual(await (await get()).json(), {
      ok: true,
      configured: true,
      online: true,
      lastHeartbeatAt: gateway.lastHeartbeatAt.toISOString(),
      lastReceiptAt: null,
      staleAfterSeconds: 150,
    });
  }
  gateway!.lastHeartbeatAt = new Date(now - 150_001);
  assert.equal((await (await get()).json()).online, false);
  gateway = null;
  assert.equal((await (await get()).json()).lastHeartbeatAt, null);
});
