import {
  prepareCashierOrder,
  OrderPreparationError,
  type TableOrderItemInput,
} from "@/lib/orders/prepare-cashier-order";
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createClient } from "@/lib/supabase/server";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { createKitchenTicketState } from "@/lib/kitchen/kitchen-tickets";
import { deductProductInventoryForSale, sendInventoryAlerts } from "@/lib/inventory/inventory";
import { resolveTableCheckIdentity } from "@/lib/cashier/table-checks";
import { ModifierSelectionError } from "@/lib/orders/modifier-selection-validation";
import { getPostHogClient } from "@/lib/posthog-server";

type TableOrderBody = {
  tableId?: string;
  items: TableOrderItemInput[];
  notes?: string;
};

function toDecimal(value: number) {
  return new Prisma.Decimal(value);
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user: authUser },
    } = await supabase.auth.getUser();

    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const currentUser = await prisma.staff.findUnique({
      where: { id: authUser.id },
      select: {
        id: true,
        fullName: true,
        role: true,
        isActive: true,
      },
    });

    if (!currentUser || !currentUser.isActive) {
      return NextResponse.json({ error: "Staff account not found." }, { status: 403 });
    }

    if (!hasPermission(currentUser, PERMISSIONS.ORDER_MANAGE)) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const body = (await request.json()) as TableOrderBody;
    const tableId = String(body.tableId ?? "").trim();

    if (!tableId) {
      return NextResponse.json(
        { error: "Select a table before sending the order." },
        { status: 400 },
      );
    }

    const table = await prisma.table.findFirst({
      where: {
        id: tableId,
        isActive: true,
      },
      select: {
        id: true,
        name: true,
      },
    });

    if (!table) {
      return NextResponse.json({ error: "Selected table is not active." }, { status: 400 });
    }

    if (!Array.isArray(body.items) || body.items.length === 0) {
      return NextResponse.json({ error: "No items provided." }, { status: 400 });
    }

    const { preparedLines, calculatedTotal, savedOrderItems } = await prepareCashierOrder(
      body.items,
    );

    const result = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT "id" FROM "Table" WHERE "id" = ${table.id} FOR UPDATE`,
        );

        const latestOpenOrder = await tx.order.findFirst({
          where: {
            tableId: table.id,
            status: "OPEN",
            type: "DINE_IN",
          },
          orderBy: [{ createdAt: "desc" }, { orderNumber: "desc" }],
          select: {
            id: true,
            orderNumber: true,
            tableCheckId: true,
            tableCheckRound: true,
            tableCheck: {
              select: {
                id: true,
                checkNumber: true,
              },
            },
          },
        });

        let tableCheckId = latestOpenOrder?.tableCheck?.id ?? null;
        let roundNumber = 1;

        if (latestOpenOrder && latestOpenOrder.tableCheck) {
          const roundAggregate = await tx.order.aggregate({
            where: { tableCheckId: latestOpenOrder.tableCheck.id },
            _max: { tableCheckRound: true },
          });
          roundNumber = (roundAggregate._max.tableCheckRound ?? 1) + 1;
        } else if (latestOpenOrder) {
          const legacyCheck = await tx.tableCheck.create({
            data: {
              checkNumber: latestOpenOrder.orderNumber,
              tableId: table.id,
            },
          });
          tableCheckId = legacyCheck.id;
          roundNumber = 2;

          await tx.order.update({
            where: { id: latestOpenOrder.id },
            data: {
              tableCheckId: legacyCheck.id,
              tableCheckRound: 1,
            },
          });
        }

        let createdOrder;

        if (tableCheckId) {
          createdOrder = await tx.order.create({
            data: {
              type: "DINE_IN",
              status: "OPEN",
              notes: body.notes?.trim() || null,
              total: toDecimal(calculatedTotal),
              tableId: table.id,
              tableCheckId,
              tableCheckRound: roundNumber,
              cashierId: currentUser.id,
            },
            include: {
              tableCheck: { select: { checkNumber: true } },
            },
          });
        } else {
          const firstOrder = await tx.order.create({
            data: {
              type: "DINE_IN",
              status: "OPEN",
              notes: body.notes?.trim() || null,
              total: toDecimal(calculatedTotal),
              tableId: table.id,
              cashierId: currentUser.id,
            },
          });
          const tableCheck = await tx.tableCheck.create({
            data: {
              checkNumber: firstOrder.orderNumber,
              tableId: table.id,
            },
          });

          createdOrder = await tx.order.update({
            where: { id: firstOrder.id },
            data: {
              tableCheckId: tableCheck.id,
              tableCheckRound: 1,
            },
            include: {
              tableCheck: { select: { checkNumber: true } },
            },
          });
        }

        await tx.orderItem.createMany({
          data: preparedLines.map((line, index) => ({
            id: savedOrderItems[index]?.id ?? crypto.randomUUID(),
            orderId: createdOrder.id,
            productId: line.productId,
            productName: line.productName,
            qty: line.qty,
            unitPrice: toDecimal(line.unitPrice),
            lineTotal: toDecimal(line.lineTotal),
            ...line.costSnapshot,
            station: line.station,
            assignedUserId: line.assignedBaristaId,
          })),
        });

        const modifierRows = preparedLines.flatMap((line, index) =>
          line.modifiers.map((modifier) => ({
            orderItemId: savedOrderItems[index]?.id ?? "",
            modifierId: modifier.optionId,
            modifierName: modifier.optionName,
            qty: modifier.qty,
            price: toDecimal(modifier.price),
          })),
        );

        if (modifierRows.length > 0) {
          await tx.orderItemModifier.createMany({
            data: modifierRows,
          });
        }

        await createKitchenTicketState(tx, {
          orderId: createdOrder.id,
          lines: preparedLines,
          actorUserId: currentUser.id,
        });

        const [inventoryAlerts, checkTotal] = await Promise.all([
          deductProductInventoryForSale(
            tx,
            preparedLines.map((line) => ({
              productId: line.productId,
              qty: line.qty,
            })),
            createdOrder.id,
            currentUser.id,
          ),
          tx.order.aggregate({
            where: {
              tableCheckId: createdOrder.tableCheckId,
              status: "OPEN",
            },
            _sum: { total: true },
          }),
        ]);

        return {
          order: createdOrder,
          appendedToExisting: Boolean(latestOpenOrder),
          checkTotal: Number(checkTotal._sum.total ?? 0),
          inventoryAlerts,
        };
      },
      { timeout: 15000, maxWait: 5000 },
    );

    await sendInventoryAlerts(result.inventoryAlerts);

    const posthog = getPostHogClient();
    if (posthog) {
      posthog.capture({
        distinctId: currentUser.id,
        event: "table_order_placed",
        properties: {
          table_name: table.name,
          item_count: preparedLines.length,
          total: calculatedTotal,
          appended_to_existing: result.appendedToExisting,
          cashier_role: currentUser.role,
          order_id: result.order.id,
        },
      });
      await posthog.flush();
    }

    const order = result.order;
    const identity = resolveTableCheckIdentity(order);
    return NextResponse.json({
      success: true,
      order: {
        id: order.id,
        ...identity,
        appended: result.appendedToExisting,
        tableName: table.name,
        total: calculatedTotal,
        checkTotal: result.checkTotal,
        createdAt: order.createdAt.toISOString(),
      },
    });
  } catch (error) {
    if (error instanceof OrderPreparationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof ModifierSelectionError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    console.error("Table order error:", error);

    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Failed to create table order.",
      },
      { status: 500 },
    );
  }
}
