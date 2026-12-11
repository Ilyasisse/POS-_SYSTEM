import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { Prisma } from "@prisma/client";
import "tsx";

const mocks = {
  "fixture:database":
    "exports.database = new Proxy({}, {get: (_, key) => globalThis.paymentTenantFixture.base[key]});",
  "fixture:headers":
    "exports.headers = async () => new Headers({host: globalThis.paymentTenantFixture.host});",
  "fixture:server-only": "",
  "fixture:checks": "exports.closeSettledTableChecks = async () => {};",
  "fixture:auth":
    "exports.currentPaymentReceiptUser = async () => globalThis.paymentTenantFixture.user;",
  "fixture:matching":
    "exports.autoMatchCustomerReceipt = async (id) => globalThis.paymentTenantFixture.checkMatchingContext(id);",
};
const aliases = {
  "@/lib/database": "fixture:database",
  "next/headers": "fixture:headers",
  "server-only": "fixture:server-only",
  "@/lib/cashier/table-checks": "fixture:checks",
  "@/lib/payments/payment-receipt-route-auth": "fixture:auth",
  "@/lib/payments/customer-checkout": "fixture:matching",
};
const hooks = registerHooks({
  resolve(specifier, ctx, go) {
    return aliases[specifier]
      ? { url: aliases[specifier], shortCircuit: true }
      : go(specifier, ctx);
  },
  load(url, ctx, go) {
    return Object.hasOwn(mocks, url)
      ? { format: "commonjs", source: mocks[url], shortCircuit: true }
      : go(url, ctx);
  },
});
const require = createRequire(import.meta.url);
function actual(path) {
  const loaded = require(path);
  return loaded.default ?? loaded;
}
const { prisma } = actual("../../src/lib/prisma.ts");
const { withCafeteria, cafeteriaContext } = actual("../../src/lib/cafeteria/context.ts");
const service = actual("../../src/lib/payments/mobile-money-receipts.ts");
const receiptRoute = actual("../../src/app/api/webhooks/payments/macrodroid/route.ts");
const heartbeatRoute = actual("../../src/app/api/webhooks/payments/macrodroid/heartbeat/route.ts");
const statusRoute = actual("../../src/app/api/payment-gateway/status/route.ts");
const savedEnv = Object.fromEntries(
  ["MASHALLAH_DOMAIN", "MACRODROID_PAYMENT_WEBHOOK_SECRET", "MACRODROID_PAYMENT_SMS_SENDER"].map(
    (k) => [k, process.env[k]],
  ),
);
process.env.MASHALLAH_DOMAIN = "mashallahcafe.com";
process.env.MACRODROID_PAYMENT_WEBHOOK_SECRET = "local-regression-token";
process.env.MACRODROID_PAYMENT_SMS_SENDER = "898";
const incoming =
  "[SAHAL] Tix:900001, Waxaad $26 ka heshay TEST CUSTOMER(252900000000) Tar 10/12/26 05:21:59, Haraagaagu waa $235.55.";

function tagged(strings, values) {
  return { text: strings.reduce((sql, s, i) => sql + (i ? "$" + i : "") + s, ""), values };
}
async function fixture() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE pos_cafeteria_runtime NOLOGIN;
    CREATE TABLE "MobileMoneyReceipt" (
      id text PRIMARY KEY, "cafeteriaId" text NOT NULL DEFAULT current_setting('app.cafeteria_id',true),
      fingerprint text NOT NULL, method text NOT NULL, "providerReference" text, status text NOT NULL, payload jsonb NOT NULL,
      UNIQUE ("cafeteriaId",fingerprint), UNIQUE ("cafeteriaId",method,"providerReference"));
    CREATE TABLE "PaymentGatewayStatus" (
      id text PRIMARY KEY, "cafeteriaId" text NOT NULL DEFAULT current_setting('app.cafeteria_id',true),
      sender text NOT NULL, "lastHeartbeatAt" timestamptz NOT NULL, "lastReceiptAt" timestamptz);
    GRANT USAGE ON SCHEMA public TO pos_cafeteria_runtime;
    GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO pos_cafeteria_runtime;
    ALTER TABLE "MobileMoneyReceipt" ENABLE ROW LEVEL SECURITY;
    CREATE POLICY tenant_receipts ON "MobileMoneyReceipt" TO pos_cafeteria_runtime
      USING ("cafeteriaId"=current_setting('app.cafeteria_id',true))
      WITH CHECK ("cafeteriaId"=current_setting('app.cafeteria_id',true));
    INSERT INTO "PaymentGatewayStatus" VALUES ('mashallah:macrodroid-898','mashallah','898','2026-12-01','2026-12-01');
  `);
  const restore = (row) =>
    row && {
      ...row.payload,
      id: row.id,
      status: row.status,
      receivedAt: new Date(row.payload.receivedAt),
      ...(row.payload.transactionAt ? { transactionAt: new Date(row.payload.transactionAt) } : {}),
    };
  function bridge(conn) {
    return {
      async $executeRaw(strings, ...values) {
        const q = tagged(strings, values);
        return conn.query(q.text, q.values);
      },
      async $executeRawUnsafe(sql) {
        return conn.exec(sql);
      },
      mobileMoneyReceipt: {
        async create({ data }) {
          const id = randomUUID();
          try {
            await conn.query(
              'INSERT INTO "MobileMoneyReceipt"(id,fingerprint,method,"providerReference",status,payload) VALUES ($1,$2,$3,$4,$5,$6)',
              [
                id,
                data.fingerprint,
                data.method,
                data.providerReference ?? null,
                data.status,
                JSON.stringify(data),
              ],
            );
          } catch (error) {
            if (error.code === "23505")
              throw new Prisma.PrismaClientKnownRequestError("Fixture unique receipt", {
                code: "P2002",
                clientVersion: Prisma.prismaVersion.client,
              });
            throw error;
          }
          return { ...data, id };
        },
        async findFirst({ where }) {
          const ref = where.OR[1] ?? {};
          return restore(
            (
              await conn.query(
                'SELECT id,status,payload FROM "MobileMoneyReceipt" WHERE fingerprint=$1 OR (method=$2 AND "providerReference"=$3) LIMIT 1',
                [where.OR[0].fingerprint, ref.method ?? null, ref.providerReference ?? null],
              )
            ).rows[0],
          );
        },
        async findUnique({ where }) {
          return restore(
            (
              await conn.query('SELECT id,status,payload FROM "MobileMoneyReceipt" WHERE id=$1', [
                where.id,
              ])
            ).rows[0],
          );
        },
      },
      paymentGatewayStatus: {
        async findUnique({ where }) {
          return (
            (await conn.query('SELECT * FROM "PaymentGatewayStatus" WHERE id=$1', [where.id]))
              .rows[0] ?? null
          );
        },
        async create({ data }) {
          return (
            await conn.query(
              'INSERT INTO "PaymentGatewayStatus"(id,sender,"lastHeartbeatAt","lastReceiptAt") VALUES ($1,$2,$3,$4) RETURNING *',
              [data.id, data.sender, data.lastHeartbeatAt, data.lastReceiptAt ?? null],
            )
          ).rows[0];
        },
        async update({ where, data }) {
          const fields = Object.keys(data);
          assert.ok(
            fields.every((k) => ["sender", "lastHeartbeatAt", "lastReceiptAt"].includes(k)),
          );
          return (
            await conn.query(
              'UPDATE "PaymentGatewayStatus" SET ' +
                fields.map((k, i) => '"' + k + '"=$' + (i + 2)).join(",") +
                " WHERE id=$1 RETURNING *",
              [where.id, ...fields.map((k) => data[k])],
            )
          ).rows[0];
        },
      },
    };
  }
  const base = {
    ...bridge(db),
    cafeteria: {
      findUnique: async ({ where }) =>
        where.id === "inactive"
          ? { id: where.id, isActive: false }
          : ["mashallah", "other"].includes(where.id)
            ? { id: where.id, isActive: true }
            : null,
    },
    cafeteriaDomain: {
      findUnique: async ({ where }) =>
        where.hostname === "other.example.test"
          ? { cafeteria: { id: "other", isActive: true } }
          : null,
    },
    $transaction: (work) => db.transaction((tx) => work(bridge(tx))),
  };
  globalThis.paymentTenantFixture = {
    db,
    base,
    host: "mashallahcafe.com",
    user: { id: "staff", role: "ADMIN" },
    matches: 0,
    async checkMatchingContext(id) {
      assert.equal(cafeteriaContext.getStore(), "mashallah");
      assert.ok(await prisma.mobileMoneyReceipt.findUnique({ where: { id } }));
      this.matches++;
    },
  };
  return globalThis.paymentTenantFixture;
}
function request(message = incoming, authorized = true) {
  return new Request("https://mashallahcafe.com/api/webhooks/payments/macrodroid", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(authorized ? { authorization: "Bearer local-regression-token" } : {}),
    },
    body: JSON.stringify({ sender: "898", message }),
  });
}
test("real payment routes preserve ownership, deduplication and heartbeat state on the migrated schema", async () => {
  const f = await fixture();
  const originalError = console.error;
  console.error = () => {};
  try {
    // The production failure without the parent branch's scoped Prisma client.
    await assert.rejects(
      f.base.$transaction((tx) =>
        tx.mobileMoneyReceipt.create({
          data: {
            sender: "898",
            rawMessage: incoming,
            fingerprint: "unscoped-control",
            method: "GOLIS",
            status: "AVAILABLE",
          },
        }),
      ),
      (error) =>
        error.code === "23502" &&
        error.column === "cafeteriaId" &&
        error.table === "MobileMoneyReceipt",
    );
    assert.equal((await receiptRoute.POST(request(incoming, false))).status, 401);
    assert.equal(
      (await heartbeatRoute.POST(new Request("https://mashallahcafe.com", { method: "POST" })))
        .status,
      401,
    );
    const response = await receiptRoute.POST(request());
    assert.equal(response.status, 201);
    const first = await response.json();
    assert.equal(first.duplicate, false);
    const duplicate = await receiptRoute.POST(request());
    assert.equal(duplicate.status, 200);
    assert.equal((await duplicate.json()).receiptId, first.receiptId);
    assert.deepEqual(
      (
        await f.db.query(
          'SELECT "cafeteriaId",count(*)::int n FROM "MobileMoneyReceipt" GROUP BY "cafeteriaId"',
        )
      ).rows,
      [{ cafeteriaId: "mashallah", n: 1 }],
    );
    assert.equal(f.matches, 2);
    const before = (await f.db.query('SELECT "lastReceiptAt" FROM "PaymentGatewayStatus"')).rows[0]
      .lastReceiptAt;
    assert.equal(
      (
        await heartbeatRoute.POST(
          new Request("https://mashallahcafe.com", {
            method: "POST",
            headers: { authorization: "Bearer local-regression-token", "x-sms-sender": "898" },
          }),
        )
      ).status,
      200,
    );
    const rows = (
      await f.db.query('SELECT id,"cafeteriaId","lastReceiptAt" FROM "PaymentGatewayStatus"')
    ).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, "mashallah:macrodroid-898");
    assert.equal(rows[0].cafeteriaId, "mashallah");
    assert.equal(rows[0].lastReceiptAt.getTime(), before.getTime());
    const status = await statusRoute.GET();
    assert.equal(status.status, 200);
    assert.equal((await status.json()).online, true);
    assert.equal((await receiptRoute.POST(request("not a transaction"))).status, 202);
    assert.equal(cafeteriaContext.getStore(), undefined);
    assert.equal(
      (await f.db.query("SELECT nullif(current_setting('app.cafeteria_id',true),'') value")).rows[0]
        .value,
      null,
    );
    f.host = "unmapped.example.test";
    const countBefore = (await f.db.query('SELECT count(*)::int n FROM "MobileMoneyReceipt"'))
      .rows[0].n;
    assert.equal(
      (await receiptRoute.POST(request(incoming.replace("900001", "900002")))).status,
      500,
    );
    assert.equal(
      (await f.db.query('SELECT count(*)::int n FROM "MobileMoneyReceipt"')).rows[0].n,
      countBefore,
    );
    f.host = "mashallahcafe.com";
    // Same provider reference/fingerprint may exist in another cafeteria.
    await withCafeteria("other", () =>
      service.ingestMobileMoneyReceipt({ sender: "898", rawMessage: incoming }),
    );
    assert.deepEqual(
      (
        await f.db.query(
          'SELECT "cafeteriaId",count(*)::int n FROM "MobileMoneyReceipt" GROUP BY "cafeteriaId" ORDER BY "cafeteriaId"',
        )
      ).rows,
      [
        { cafeteriaId: "mashallah", n: 2 },
        { cafeteriaId: "other", n: 1 },
      ],
    );
    await withCafeteria("other", async () =>
      assert.equal(
        await prisma.mobileMoneyReceipt.findUnique({ where: { id: first.receiptId } }),
        undefined,
      ),
    );
    await assert.rejects(
      withCafeteria("inactive", () => service.recordMacrodroidHeartbeat("898")),
      /unavailable/,
    );
    assert.equal(cafeteriaContext.getStore(), undefined);
  } finally {
    console.error = originalError;
    await f.db.close();
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    hooks.deregister();
    delete globalThis.paymentTenantFixture;
  }
});
