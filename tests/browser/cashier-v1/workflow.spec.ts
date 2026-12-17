import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { randomUUID } from "node:crypto";

const connectionString = process.env.CASHIER_V1_TEST_DATABASE_URL!;
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
const run = randomUUID().slice(0, 8);
const a = "3aa74db5-3143-46f2-93bf-" + run + "0001";
const b = "3aa74db5-3143-46f2-93bf-" + run + "0002";
const manager = "3aa74db5-3143-46f2-93bf-" + run + "0003";
const tea = "V1 Browser Tea " + run;
const coffee = "V1 Browser Coffee " + run;

async function login(context: BrowserContext, id: string) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 7200;
  const body = Buffer.from(
    JSON.stringify({
      sub: id,
      exp,
      aud: "authenticated",
      role: "authenticated",
      iss: "http://127.0.0.1:43107/auth/v1",
    }),
  ).toString("base64url");
  const session = {
    access_token: header + "." + body + ".local-fixture",
    refresh_token: "local-fixture",
    token_type: "bearer",
    expires_in: 7200,
    expires_at: exp,
    user: { id, aud: "authenticated", role: "authenticated", email: id + "@example.test" },
  };
  await context.addCookies([
    {
      name: "sb-127-auth-token",
      value: "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url"),
      domain: "127.0.0.1",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
}
async function transfer(amount: string, label: string) {
  return db.mobileMoneyReceipt.create({
    data: {
      sender: "898",
      providerLabel: "SAHAL",
      method: "GOLIS",
      direction: "INCOMING",
      status: "AVAILABLE",
      amount,
      providerReference: "browser-" + randomUUID(),
      fingerprint: randomUUID(),
      counterpartyLabel: label + " " + run,
      counterpartyIdentifiers: ["252901234567"],
      transactionAt: new Date(),
      rawMessage: "Browser fixture",
    },
  });
}
async function unpaid(cashierId: string, amount = "5.20") {
  return db.order.create({
    data: {
      isCashierV1: true,
      cashierId,
      total: amount,
      type: "DINE_IN",
      v1SubmissionKey: randomUUID(),
      v1SubmissionHash: "browser-fixture",
    },
  });
}
async function sendOrder(page: Page, product: string) {
  await page.goto("/cashiers/v1/order");
  await expect(page.getByText("Select an available table", { exact: true })).toHaveCount(0);
  await page
    .locator('[data-slot="card"]')
    .filter({ has: page.getByRole("heading", { name: product, exact: true }) })
    .getByRole("button", { name: "Add", exact: true })
    .click();
  await page.getByRole("button", { name: "Send to Kitchen", exact: true }).click();
  await expect(page).toHaveURL(/\/cashiers\/v1\?orderStatus=sent/);
}
test.beforeAll(async () => {
  for (const [id, fullName, role] of [
    [a, "Browser Cashier A", "CASHIER"],
    [b, "Browser Cashier B", "CASHIER"],
    [manager, "Browser Manager", "MANAGER"],
  ] as const) {
    await db.staff.upsert({
      where: { id },
      create: { id, fullName, role, email: id + "@example.test" },
      update: { fullName, role, isActive: true },
    });
  }
  const category = await db.category.create({
    data: { name: "Browser Menu " + run, station: "FAST_FOOD" },
  });
  for (const [name, price] of [
    [tea, "5.20"],
    [coffee, "3.00"],
  ])
    await db.product.create({
      data: {
        name,
        price,
        categoryId: category.id,
        trackStock: true,
        stockQty: 100,
        lowStockThreshold: 0,
      },
    });
});
test.afterAll(async () => {
  await db.$disconnect();
});

test("cashier submits two table-free orders and settles exact transfers while retaining other debt", async ({
  page,
  context,
}) => {
  await login(context, a);
  await page.goto("/cashiers/v1");
  await expect(page.getByRole("heading", { name: "Cashier V1", exact: true })).toBeVisible();
  await sendOrder(page, tea);
  await sendOrder(page, coffee);
  const orders = await db.order.findMany({
    where: {
      cashierId: a,
      isCashierV1: true,
      orderItems: { some: { productName: { in: [tea, coffee] } } },
    },
    orderBy: { createdAt: "asc" },
  });
  expect(orders).toHaveLength(2);
  expect(
    await db.kitchenTicketState.count({ where: { orderId: { in: orders.map((o) => o.id) } } }),
  ).toBe(2);
  await expect(page.getByLabel("Outstanding balance")).toContainText("−$8.20");
  const [r1, r2, wrong, small] = await Promise.all([
    transfer("5.20", "BROWSER SAME ONE"),
    transfer("5.20", "BROWSER SAME TWO"),
    transfer("5.00", "BROWSER WRONG AMOUNT"),
    transfer("3.00", "BROWSER SMALL"),
  ]);
  await page.goto("/cashiers/v1/orders/" + orders[0].id);
  await page.getByLabel("Search unassigned payments").fill(run);
  await expect(page.getByRole("article").filter({ hasText: r1.counterpartyLabel! })).toBeVisible();
  await expect(page.getByRole("article").filter({ hasText: r2.counterpartyLabel! })).toBeVisible();
  await expect(
    page.getByRole("article").filter({ hasText: wrong.counterpartyLabel! }).getByRole("button"),
  ).toBeDisabled();
  await page
    .getByRole("article")
    .filter({ hasText: r1.counterpartyLabel! })
    .getByRole("button", { name: "Apply transfer" })
    .click();
  await expect(page).toHaveURL(/\/cashiers\/v1$/);
  await expect(page.getByLabel("Outstanding balance")).toContainText("−$3.00");
  await expect(
    page.getByRole("link").filter({ hasText: "Order #" + orders[1].orderNumber }),
  ).toBeVisible();
  await page.goto("/cashiers/v1/orders/" + orders[1].id);
  await page.getByLabel("Search unassigned payments").fill(small.providerReference!);
  await page.getByRole("button", { name: "Apply transfer", exact: true }).click();
  await expect(page).toHaveURL(/\/cashiers\/v1$/);
  await expect(page.getByLabel("Outstanding balance")).toContainText("$0.00");
  const stock = await db.product.findMany({ where: { name: { in: [tea, coffee] } } });
  expect(stock.every((product) => product.stockQty.toNumber() === 99)).toBe(true);
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  await page.goto("/print/orders/" + orders[0].id);
  await expect(page.getByText(tea, { exact: false }).first()).toBeVisible();
});

test("manager corrects A’s wrong match onto B’s order with an audit trail", async ({
  page,
  context,
}) => {
  const [oa, ob, r] = await Promise.all([
    unpaid(a),
    unpaid(b),
    transfer("5.20", "BROWSER CORRECTION"),
  ]);
  await login(context, a);
  expect(
    (
      await context.request.post("/api/cashier/v1/orders/" + oa.id + "/payments", {
        data: { receiptId: r.id },
      })
    ).ok(),
  ).toBe(true);
  await login(context, b);
  expect(
    (
      await context.request.post("/api/cashier/v1/orders/" + oa.id + "/payments", {
        data: { receiptId: r.id },
      })
    ).status(),
  ).toBe(403);
  await login(context, manager);
  await page.goto("/admin/payment-review");
  const card = page
    .getByRole("article")
    .filter({ hasText: r.providerReference! })
    .filter({ hasText: "Unassign transfer" });
  await card.getByRole("button", { name: "Unassign transfer" }).click();
  await page.getByLabel("Correction reason").fill("The customer belongs to Cashier B");
  await page.getByRole("button", { name: "Confirm unassignment" }).click();
  await expect(card).toHaveCount(0);
  await page.getByLabel("Search unpaid V1 orders").fill("#" + ob.orderNumber);
  await page.getByLabel("Unpaid order", { exact: true }).selectOption(ob.id);
  await page.getByLabel("Search unassigned payments").fill(r.providerReference!);
  await page.getByRole("button", { name: "Apply transfer", exact: true }).click();
  await expect
    .poll(async () => (await db.order.findUniqueOrThrow({ where: { id: ob.id } })).status)
    .toBe("PAID");
  expect((await db.order.findUniqueOrThrow({ where: { id: oa.id } })).status).toBe("OPEN");
  expect(await db.auditLog.count({ where: { entityId: r.id } })).toBe(3);
});

test("older debt is separate and legacy URLs retain V2 and query parameters", async ({
  page,
  context,
}) => {
  await login(context, b);
  const old = await unpaid(b, "7.00");
  await db.order.update({
    where: { id: old.id },
    data: { createdAt: new Date("2026-11-01T10:00:00+03:00") },
  });
  await page.goto("/cashiers/v1");
  await expect(page.getByRole("link").filter({ hasText: "Order #" + old.orderNumber })).toHaveCount(
    0,
  );
  await page.getByRole("link", { name: /Older unpaid orders/ }).click();
  await expect(
    page.getByRole("link").filter({ hasText: "Order #" + old.orderNumber }),
  ).toBeVisible();
  await page.goto("/cashier?probe=preserved");
  await expect(page).toHaveURL(/\/cashiers\?probe=preserved/);
  await expect(page.getByRole("heading", { name: "Cashier table settlement" })).toBeVisible();
});

test("mobile cashier can send an order without a table picker", async ({ page, context }) => {
  await login(context, a);
  await page.setViewportSize({ width: 390, height: 844 });
  const before = await db.order.count({ where: { cashierId: a, isCashierV1: true } });
  await sendOrder(page, tea);
  expect(await db.order.count({ where: { cashierId: a, isCashierV1: true } })).toBe(before + 1);
});

test("send to kitchen succeeds with required hosted cafeteria defaults", async ({
  page,
  context,
}) => {
  const cafeteriaId = "browser-cafeteria-" + run;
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
  try {
    await db.$executeRawUnsafe('ALTER TABLE "Staff" ADD COLUMN "cafeteriaId" text');
    await db.$executeRaw`UPDATE "Staff" SET "cafeteriaId" = ${cafeteriaId} WHERE id = ${a}`;
    for (const table of tables) {
      await db.$executeRawUnsafe(
        `ALTER TABLE "${table}" ADD COLUMN "cafeteriaId" text NOT NULL DEFAULT 'legacy-browser-fixture'`,
      );
      await db.$executeRawUnsafe(
        `ALTER TABLE "${table}" ALTER COLUMN "cafeteriaId" SET DEFAULT nullif(current_setting('app.cafeteria_id', true), '')`,
      );
    }
    await login(context, a);
    await sendOrder(page, tea);
    for (const table of ["Order", "OrderItem", "KitchenTicketState", "StockEvent", "AuditLog"]) {
      const [row] = await db.$queryRawUnsafe<{ count: number }[]>(
        `SELECT count(*)::int AS count FROM "${table}" WHERE "cafeteriaId" = $1`,
        cafeteriaId,
      );
      expect(row.count, table).toBe(1);
    }
  } finally {
    for (const table of [...tables, "Staff"])
      await db.$executeRawUnsafe(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "cafeteriaId"`);
  }
});
