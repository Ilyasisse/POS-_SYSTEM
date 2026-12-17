import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const connectionString = process.env.CASHIER_V1_TEST_DATABASE_URL;
describe("Cashier V1 real PostgreSQL transactions", { skip: !connectionString }, () => {
  if (!connectionString) return;
  const url = new URL(connectionString);
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || !url.pathname.startsWith("/cashier_v1"))
    throw new Error("V1 integration tests require an isolated loopback cashier_v1 database.");
  process.env.DATABASE_URL = connectionString;
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const db2 = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const prefix = "v1-test-" + randomUUID();
  const a = { id: prefix + "-a", fullName: "Cashier A", role: "CASHIER" as const };
  const b = { id: prefix + "-b", fullName: "Cashier B", role: "CASHIER" as const };
  const manager = { id: prefix + "-manager", fullName: "Manager", role: "MANAGER" as const };
  let services: typeof import("../../src/lib/cashier/v1/payments");
  let submit: typeof import("../../src/lib/cashier/v1/orders");
  let queries: typeof import("../../src/lib/cashier/v1/queries");
  let inbox: typeof import("../../src/lib/payments/mobile-money-receipts");
  let productId: string;
  before(async () => {
    [services, submit, queries, inbox] = await Promise.all([
      import("../../src/lib/cashier/v1/payments"),
      import("../../src/lib/cashier/v1/orders"),
      import("../../src/lib/cashier/v1/queries"),
      import("../../src/lib/payments/mobile-money-receipts"),
    ]);
    for (const actor of [a, b, manager])
      await db.staff.create({ data: { ...actor, email: actor.id + "@example.test" } });
    const category = await db.category.create({ data: { name: prefix, station: "FAST_FOOD" } });
    const product = await db.product.create({
      data: {
        name: prefix,
        price: "5.20",
        categoryId: category.id,
        trackStock: true,
        stockQty: 100,
        lowStockThreshold: 0,
      },
    });
    productId = product.id;
  });
  after(async () => {
    await db.$disconnect();
    await db2.$disconnect();
    const { prisma } = await import("../../src/lib/prisma");
    await prisma.$disconnect();
  });
  const order = (cashier = a, total = "5.20") =>
    db.order.create({
      data: {
        isCashierV1: true,
        cashierId: cashier.id,
        total,
        type: "DINE_IN",
        v1SubmissionKey: randomUUID(),
        v1SubmissionHash: "test",
      },
    });
  const receipt = (amount = "5.20") =>
    db.mobileMoneyReceipt.create({
      data: {
        sender: "898",
        providerLabel: "SAHAL",
        method: "GOLIS",
        direction: "INCOMING",
        status: "AVAILABLE",
        amount,
        providerReference: randomUUID(),
        fingerprint: randomUUID(),
        rawMessage: "local integration test",
        transactionAt: new Date(),
        counterpartyLabel: "Customer Example",
        counterpartyIdentifiers: ["252901234567"],
      },
    });

  test("one transfer cannot be claimed by two cashiers on separate connections", async () => {
    const [oa, ob, r] = await Promise.all([order(a), order(b), receipt()]);
    const results = await Promise.allSettled([
      services.assignCashierV1Receipt({ orderId: oa.id, receiptId: r.id, actor: a }, db),
      services.assignCashierV1Receipt({ orderId: ob.id, receiptId: r.id, actor: b }, db2),
    ]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    const payments = await db.payment.findMany({ where: { mobileMoneyReceiptId: r.id } });
    assert.equal(payments.length, 1);
    assert.equal(payments[0].amountPaid.toFixed(2), "5.20");
    assert.equal(
      await db.order.count({ where: { id: { in: [oa.id, ob.id] }, status: "PAID" } }),
      1,
    );
  });
  test("two different receipts cannot both settle one order", async () => {
    const [o, r1, r2] = await Promise.all([order(), receipt(), receipt()]);
    const results = await Promise.allSettled(
      [r1, r2].map((r, index) =>
        services.assignCashierV1Receipt(
          { orderId: o.id, receiptId: r.id, actor: a },
          index ? db2 : db,
        ),
      ),
    );
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(await db.payment.count({ where: { orderId: o.id } }), 1);
    assert.equal(
      await db.mobileMoneyReceipt.count({
        where: { id: { in: [r1.id, r2.id] }, status: "AVAILABLE" },
      }),
      1,
    );
  });
  test("identical assignment retries succeed once and cashiers cannot take another cashier’s order", async () => {
    const [o, r] = await Promise.all([order(), receipt()]);
    await assert.rejects(
      services.assignCashierV1Receipt({ orderId: o.id, receiptId: r.id, actor: b }, db),
      /another cashier/,
    );
    await services.assignCashierV1Receipt({ orderId: o.id, receiptId: r.id, actor: a }, db);
    await services.assignCashierV1Receipt({ orderId: o.id, receiptId: r.id, actor: a }, db2);
    assert.equal(await db.payment.count({ where: { orderId: o.id } }), 1);
  });
  test("wrong-value receipts remain unassigned and equal-value receipts stay distinct", async () => {
    const [o, wrong, same1, same2] = await Promise.all([
      order(),
      receipt("5.00"),
      receipt(),
      receipt(),
    ]);
    await assert.rejects(
      services.assignCashierV1Receipt({ orderId: o.id, receiptId: wrong.id, actor: a }, db),
      /exactly match/,
    );
    const available = await queries.getV1AvailableReceipts();
    assert.ok(available.some((r) => r.id === wrong.id));
    assert.ok(available.some((r) => r.id === same1.id));
    assert.ok(available.some((r) => r.id === same2.id));
  });
  test("management reversal reopens the owner’s order without changing kitchen state", async () => {
    const [oa, ob, r] = await Promise.all([order(a), order(b), receipt()]);
    await db.kitchenTicketState.create({ data: { orderId: oa.id, pickupStatus: "READY" } });
    await services.assignCashierV1Receipt({ orderId: oa.id, receiptId: r.id, actor: a }, db);
    await assert.rejects(
      services.reverseCashierV1Receipt(
        { receiptId: r.id, expectedOrderId: oa.id, actor: a, reason: "Wrong customer" },
        db,
      ),
      /Forbidden/,
    );
    await services.reverseCashierV1Receipt(
      {
        receiptId: r.id,
        expectedOrderId: oa.id,
        actor: manager,
        reason: "Customer belongs to Cashier B",
      },
      db,
    );
    assert.equal((await db.order.findUniqueOrThrow({ where: { id: oa.id } })).status, "OPEN");
    assert.equal(
      (await db.kitchenTicketState.findUniqueOrThrow({ where: { orderId: oa.id } })).pickupStatus,
      "READY",
    );
    await services.assignCashierV1Receipt({ orderId: ob.id, receiptId: r.id, actor: manager }, db);
    assert.equal((await db.order.findUniqueOrThrow({ where: { id: ob.id } })).status, "PAID");
    await assert.rejects(
      services.reverseCashierV1Receipt(
        { receiptId: r.id, expectedOrderId: oa.id, actor: manager, reason: "Stale correction" },
        db,
      ),
      /assignment has changed/,
    );
    const history = await db.auditLog.findMany({
      where: { entityId: r.id },
      orderBy: { createdAt: "asc" },
    });
    assert.equal(history.length, 3);
    assert.equal(history[1].actorUserId, manager.id);
    assert.equal(history[1].reason, "Customer belongs to Cashier B");
    assert.equal((history[1].previousValue as { payments: unknown[] }).payments.length, 1);
  });
  test("concurrent corrections cannot reverse the same allocation twice", async () => {
    const [o, r] = await Promise.all([order(), receipt()]);
    await services.assignCashierV1Receipt({ orderId: o.id, receiptId: r.id, actor: a }, db);
    const results = await Promise.allSettled(
      [db, db2].map((client) =>
        services.reverseCashierV1Receipt(
          {
            receiptId: r.id,
            expectedOrderId: o.id,
            actor: manager,
            reason: "Correct wrong customer",
          },
          client,
        ),
      ),
    );
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(await db.payment.count({ where: { mobileMoneyReceiptId: r.id } }), 0);
  });
  test("V2 and V1 claims serialize on the shared receipt", async () => {
    const table = await db.table.create({ data: { name: prefix + randomUUID() } });
    const v2 = await db.order.create({
      data: { tableId: table.id, type: "DINE_IN", cashierId: b.id, total: "5.20" },
    });
    const request = await db.paymentRequest.create({
      data: {
        batchKey: randomUUID(),
        lineIndex: 0,
        tableId: table.id,
        cashierId: b.id,
        cashierName: b.fullName,
        method: "GOLIS",
        payerName: "Customer Example",
        payerPhone: "901234567",
        expectedAmount: "5.20",
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    const [v1, r] = await Promise.all([order(), receipt()]);
    const results = await Promise.allSettled([
      services.assignCashierV1Receipt({ orderId: v1.id, receiptId: r.id, actor: a }, db2),
      inbox.assignMobileMoneyReceipt({ receiptId: r.id, paymentRequestId: request.id, cashier: b }),
    ]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(await db.payment.count({ where: { mobileMoneyReceiptId: r.id } }), 1);
    assert.equal(
      await db.order.count({ where: { id: { in: [v1.id, v2.id] }, status: "PAID" } }),
      1,
    );
  });
  test("duplicate MacroDroid deliveries create one receipt", async () => {
    const tix = String(Date.now()) + "77";
    const rawMessage =
      "[SAHAL] Tix:" +
      tix +
      ", Waxaad $5.20 ka heshay CUSTOMER EXAMPLE(252901234567) Tar 15/12/26 12:00:00, Haraagaagu waa $50.";
    const results = await Promise.all(
      [rawMessage, "  " + rawMessage.replaceAll(" ", "   ")].map((message) =>
        inbox.ingestMobileMoneyReceipt({ sender: "898", rawMessage: message }),
      ),
    );
    assert.equal(results[0].receipt.id, results[1].receipt.id);
    assert.equal(await db.mobileMoneyReceipt.count({ where: { providerReference: tix } }), 1);
  });
  test("repeated order submissions produce one kitchen ticket and one stock deduction", async () => {
    const payload = {
      submissionKey: randomUUID(),
      notes: "local test",
      items: [{ productId, qty: 1, modifiers: [] }],
    };
    const beforeStock = (
      await db.product.findUniqueOrThrow({ where: { id: productId } })
    ).stockQty.toNumber();
    const [first, second] = await Promise.all([
      submit.submitCashierV1Order(payload, a, db),
      submit.submitCashierV1Order(payload, a, db2),
    ]);
    assert.equal(first.id, second.id);
    assert.equal(first.tableId, null);
    assert.equal(first.cashierId, a.id);
    assert.equal(first.status, "OPEN");
    assert.equal(await db.kitchenTicketState.count({ where: { orderId: first.id } }), 1);
    assert.equal(
      (await db.product.findUniqueOrThrow({ where: { id: productId } })).stockQty.toNumber(),
      beforeStock - 1,
    );
    assert.equal(await db.stockEvent.count({ where: { sourceId: first.id } }), 1);
    await assert.rejects(
      submit.submitCashierV1Order({ ...payload, notes: "changed" }, a, db),
      /different order/,
    );
  });
  test("server blocks new orders throughout the closing gap", async (t) => {
    const payload = {
      submissionKey: randomUUID(),
      notes: "closed",
      items: [{ productId, qty: 1, modifiers: [] }],
    };
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-16T05:00:00+03:00") });
    await assert.rejects(submit.submitCashierV1Order(payload, a, db), /closed from 05:00/);
    t.mock.timers.setTime(new Date("2026-12-16T06:59:59+03:00").getTime());
    await assert.rejects(submit.submitCashierV1Order(payload, a, db), /closed from 05:00/);
    assert.equal(await db.order.count({ where: { v1SubmissionKey: payload.submissionKey } }), 0);
  });
  test("older debt stays separate and reopens under the original owner", async () => {
    const owner = { ...a, id: prefix + "-older", fullName: "Older cashier" };
    await db.staff.create({ data: { ...owner, email: owner.id + "@example.test" } });
    const old = await order(owner);
    await db.order.update({
      where: { id: old.id },
      data: { createdAt: new Date("2026-01-01T09:00:00+03:00") },
    });
    assert.equal((await queries.getV1Workspace(owner)).balance, "0.00");
    assert.equal((await queries.getV1Workspace(owner, true)).balance, "-5.20");
    const r = await receipt();
    await services.assignCashierV1Receipt({ orderId: old.id, receiptId: r.id, actor: owner }, db);
    assert.equal((await queries.getV1Workspace(owner, true)).balance, "0.00");
    await services.reverseCashierV1Receipt(
      { receiptId: r.id, expectedOrderId: old.id, actor: manager, reason: "Wrong older receipt" },
      db,
    );
    assert.equal((await queries.getV1Workspace(owner, true)).balance, "-5.20");
    assert.equal((await queries.getV1Workspace(owner)).balance, "0.00");
  });
  test("station-free submissions create one ready ticket", async () => {
    const category = await db.category.create({ data: { name: prefix + "-ready" } });
    const product = await db.product.create({
      data: { name: "Ready item", categoryId: category.id, price: "1.00" },
    });
    const created = await submit.submitCashierV1Order(
      {
        submissionKey: randomUUID(),
        notes: "",
        items: [{ productId: product.id, qty: 1, modifiers: [] }],
      },
      a,
      db,
    );
    assert.equal(
      (await db.kitchenTicketState.findUniqueOrThrow({ where: { orderId: created.id } }))
        .pickupStatus,
      "READY",
    );
  });
  test("a reversal racing with another assignment leaves one consistent claim", async () => {
    const [oa, ob, r] = await Promise.all([order(a), order(b), receipt()]);
    await services.assignCashierV1Receipt({ orderId: oa.id, receiptId: r.id, actor: a }, db);
    await Promise.allSettled([
      services.reverseCashierV1Receipt(
        {
          receiptId: r.id,
          expectedOrderId: oa.id,
          actor: manager,
          reason: "Correct wrong cashier",
        },
        db,
      ),
      services.assignCashierV1Receipt({ orderId: ob.id, receiptId: r.id, actor: manager }, db2),
    ]);
    const current = await db.mobileMoneyReceipt.findUniqueOrThrow({ where: { id: r.id } });
    const payments = await db.payment.findMany({ where: { mobileMoneyReceiptId: r.id } });
    assert.equal((await db.order.findUniqueOrThrow({ where: { id: oa.id } })).status, "OPEN");
    assert.equal(payments.length, current.status === "AVAILABLE" ? 0 : 1);
    if (payments.length) assert.equal(payments[0].orderId, ob.id);
  });
  test("customer checkout and V1 cannot consume the same receipt", async () => {
    const customerId = randomUUID();
    await db.customer.create({
      data: { id: customerId, fullName: "Customer Example", email: customerId + "@example.test" },
    });
    const checkout = await db.customerCheckout.create({
      data: {
        customerId,
        customerName: "Customer Example",
        payerPhone: "901234567",
        amount: "5.20",
        idempotencyKey: randomUUID(),
        expiresAt: new Date(Date.now() + 3600000),
        snapshot: [
          {
            productId,
            productName: "Test item",
            qty: 1,
            station: "FAST_FOOD",
            assignedBaristaId: null,
            assignedBaristaName: null,
            unitPrice: 5.2,
            lineTotal: 5.2,
            costSnapshot: {
              unitCostSnapshot: null,
              costSnapshotSource: null,
              recipeVersionId: null,
            },
            modifiers: [],
          },
        ],
      },
    });
    const [o, r] = await Promise.all([order(), receipt()]);
    const customer = await import("../../src/lib/payments/customer-checkout");
    await Promise.allSettled([
      services.assignCashierV1Receipt({ orderId: o.id, receiptId: r.id, actor: a }, db2),
      customer.assignCustomerCheckoutReceipt({
        checkoutId: checkout.id,
        receiptId: r.id,
        staff: manager,
        allowExceptions: true,
        reviewReason: "Local race verification",
      }),
    ]);
    const claim = await db.mobileMoneyReceipt.findUniqueOrThrow({ where: { id: r.id } });
    const customerClaim = await db.customerCheckout.findUniqueOrThrow({
      where: { id: checkout.id },
    });
    assert.equal(
      Number(claim.assignedOrderId !== null) + Number(customerClaim.receiptId !== null),
      1,
    );
    assert.equal(await db.payment.count({ where: { mobileMoneyReceiptId: r.id } }), 1);
  });

  describe("submission against cafeteria-owned tables", () => {
    const cafeA = prefix + "-cafe-a";
    const cafeB = prefix + "-cafe-b";
    const ownerA = { ...a, id: prefix + "-tenant-a" };
    const ownerB = { ...b, id: prefix + "-tenant-b" };
    const unassigned = { ...a, id: prefix + "-unassigned" };
    const inactive = { ...a, id: prefix + "-inactive" };
    const tables = [
      "Order",
      "OrderItem",
      "OrderItemModifier",
      "KitchenTicketState",
      "KitchenTicketStationState",
      "KitchenTransitionEvent",
      "StockEvent",
      "AuditLog",
    ];
    let tenantProductId: string;
    let modifierId: string;
    const single = new PrismaClient({ adapter: new PrismaPg({ connectionString, max: 1 }) });
    const payload = () => ({
      submissionKey: randomUUID(),
      notes: "cafeteria regression",
      items: [{ productId: tenantProductId, qty: 1, modifiers: [{ modifierId, qty: 1 }] }],
    });
    const counts = () =>
      Promise.all(
        tables.map((table) => db.$queryRawUnsafe(`SELECT count(*)::int AS count FROM "${table}"`)),
      );

    before(async () => {
      for (const actor of [ownerA, ownerB, unassigned, inactive])
        await db.staff.create({
          data: { ...actor, email: actor.id + "@example.test", isActive: actor !== inactive },
        });
      const category = await db.category.create({ data: { name: cafeA, station: "FAST_FOOD" } });
      const group = await db.modifierGroup.create({ data: { name: cafeA } });
      const modifier = await db.modifier.create({
        data: { name: "Extra", price: "0.50", modifierGroupId: group.id },
      });
      modifierId = modifier.id;
      const product = await db.product.create({
        data: {
          name: cafeA,
          categoryId: category.id,
          price: "5.20",
          trackStock: true,
          stockQty: 100,
          lowStockThreshold: 0,
          modifiers: { connect: { id: modifierId } },
        },
      });
      tenantProductId = product.id;
      // Match the hosted defaults that Prisma's schema-only fixtures do not include.
      await db.$executeRawUnsafe('ALTER TABLE "Staff" ADD COLUMN "cafeteriaId" text');
      await db.$executeRaw`UPDATE "Staff" SET "cafeteriaId" = ${cafeA} WHERE id IN (${ownerA.id}, ${inactive.id})`;
      await db.$executeRaw`UPDATE "Staff" SET "cafeteriaId" = ${cafeB} WHERE id = ${ownerB.id}`;
      for (const table of tables) {
        await db.$executeRawUnsafe(
          `ALTER TABLE "${table}" ADD COLUMN "cafeteriaId" text NOT NULL DEFAULT 'legacy-fixture'`,
        );
        await db.$executeRawUnsafe(
          `ALTER TABLE "${table}" ALTER COLUMN "cafeteriaId" SET DEFAULT nullif(current_setting('app.cafeteria_id', true), '')`,
        );
      }
    });
    after(async () => {
      await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS v1_test_fail_audit ON "AuditLog"');
      await db.$executeRawUnsafe("DROP FUNCTION IF EXISTS v1_test_fail_audit()");
      for (const table of [...tables, "Staff"])
        await db.$executeRawUnsafe(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "cafeteriaId"`);
      await single.$disconnect();
    });

    test("required cafeteria defaults reject an order without transaction context", async () => {
      await assert.rejects(
        single.order.create({ data: { total: "5.20", cashierId: ownerA.id } }),
        (error: unknown) => (error as { code?: string }).code === "P2011",
      );
    });

    test("concurrent submissions stamp every record and deduct stock exactly once", async () => {
      const input = payload();
      const [first, second] = await Promise.all([
        submit.submitCashierV1Order(input, ownerA, db),
        submit.submitCashierV1Order(input, ownerA, db2),
      ]);
      assert.equal(first.id, second.id);
      assert.equal((await submit.submitCashierV1Order(input, ownerA, db)).id, first.id);
      for (const table of tables) {
        const rows = await db.$queryRawUnsafe<{ count: number }[]>(
          `SELECT count(*)::int AS count FROM "${table}" WHERE "cafeteriaId" = $1`,
          cafeA,
        );
        assert.equal(rows[0].count, 1, table);
      }
      assert.equal(
        (
          await db.product.findUniqueOrThrow({ where: { id: tenantProductId } })
        ).stockQty.toNumber(),
        99,
      );
    });

    test("another cashier uses their own cafeteria and pooled context resets after commit", async () => {
      const created = await submit.submitCashierV1Order(payload(), ownerB, single);
      const [row] = await single.$queryRaw<{ cafeteriaId: string }[]>`
        SELECT "cafeteriaId" FROM "Order" WHERE id = ${created.id}
      `;
      assert.equal(row.cafeteriaId, cafeB);
      const [context] = await single.$queryRaw<{ cafeteriaId: string | null }[]>`
        SELECT nullif(current_setting('app.cafeteria_id', true), '') AS "cafeteriaId"
      `;
      assert.equal(context.cafeteriaId, null);
    });

    test("missing, inactive, and unassigned staff get actionable errors without writes", async () => {
      const beforeCounts = await counts();
      for (const [actor, message] of [
        [{ ...ownerA, id: prefix + "-missing" }, /Sign in again/],
        [inactive, /Sign in again/],
        [unassigned, /no cafeteria assigned/],
      ] as const) {
        await assert.rejects(
          submit.submitCashierV1Order(payload(), actor, single),
          (error: unknown) => {
            const failure = error as { status: number; message: string };
            assert.equal(failure.status, 403);
            assert.match(failure.message, message);
            return true;
          },
        );
      }
      assert.deepEqual(await counts(), beforeCounts);
    });

    test("a late failure rolls back order, kitchen, stock, audit, and cafeteria context", async () => {
      const beforeCounts = await counts();
      const beforeStock = (await db.product.findUniqueOrThrow({ where: { id: tenantProductId } }))
        .stockQty;
      await db.$executeRawUnsafe(`CREATE FUNCTION v1_test_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'forced V1 audit failure'; END $$`);
      await db.$executeRawUnsafe(`CREATE TRIGGER v1_test_fail_audit BEFORE INSERT ON "AuditLog"
        FOR EACH ROW EXECUTE FUNCTION v1_test_fail_audit()`);
      try {
        await assert.rejects(
          submit.submitCashierV1Order(payload(), ownerA, single),
          /forced V1 audit failure/,
        );
        assert.deepEqual(await counts(), beforeCounts);
        assert.equal(
          (
            await db.product.findUniqueOrThrow({ where: { id: tenantProductId } })
          ).stockQty.toString(),
          beforeStock.toString(),
        );
        const [context] = await single.$queryRaw<{ cafeteriaId: string | null }[]>`
          SELECT nullif(current_setting('app.cafeteria_id', true), '') AS "cafeteriaId"
        `;
        assert.equal(context.cafeteriaId, null);
      } finally {
        await db.$executeRawUnsafe('DROP TRIGGER v1_test_fail_audit ON "AuditLog"');
        await db.$executeRawUnsafe("DROP FUNCTION v1_test_fail_audit()");
      }
    });
  });
});
