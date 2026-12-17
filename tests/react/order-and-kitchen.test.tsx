import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { render, fireEvent, screen, waitFor, loadReactModule, json } from "./test-utils.mjs";

const adjustmentFile = "src/app/admin/(operations)/orders/[id]/OrderAdjustmentForm.tsx";
const props = {
  orderId: "order-1",
  orderStatus: "OPEN",
  orderTotal: "10.00",
  lines: [{ id: "line-1", label: "Tea", lineTotal: "5.00" }],
  canApproveOperational: true,
  canApproveFinancial: false,
};

test("adjustment targets retain line amounts and void submits the complete order", async () => {
  const payloads: unknown[] = [];
  const loaded = loadReactModule(adjustmentFile, {
    fetch: async (_url: string, init: RequestInit) => {
      payloads.push(JSON.parse(String(init.body)));
      return json({});
    },
  });
  const Form = loaded.default as React.ComponentType<typeof props>;
  const view = render(<Form {...props} />);
  fireEvent.change(screen.getByLabelText("Apply to"), { target: { value: "line-1" } });
  assert.equal((screen.getByLabelText("Amount") as HTMLInputElement).value, "5.00");
  fireEvent.change(screen.getByLabelText("Adjustment"), { target: { value: "VOID" } });
  assert.equal((screen.getByLabelText("Amount") as HTMLInputElement).disabled, true);
  assert.match(screen.getByRole("alert").textContent ?? "", /cancels the complete order/);
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Customer cancelled" } });
  fireEvent.submit(view.container.querySelector("form")!);
  await waitFor(() => assert.equal(payloads.length, 1));
  assert.deepEqual(payloads[0], {
    type: "VOID",
    orderItemId: null,
    amount: "10.00",
    reason: "Customer cancelled",
  });
  await waitFor(() => assert.equal(loaded.toasts[0]?.tone, "success"));
});

test("paid orders expose refunds only to financial approvers", () => {
  const Form = loadReactModule(adjustmentFile).default as React.ComponentType<typeof props>;
  const view = render(
    <Form {...props} orderStatus="PAID" canApproveOperational={false} canApproveFinancial />,
  );
  assert.equal(
    screen
      .getAllByRole("option")
      .filter((option) => option.closest("select")?.id === "adjustment-type").length,
    1,
  );
  assert.equal((screen.getByLabelText("Adjustment") as HTMLSelectElement).value, "REFUND");
  view.rerender(
    <Form
      {...props}
      orderStatus="CANCELLED"
      canApproveOperational={false}
      canApproveFinancial={false}
    />,
  );
  assert.match(screen.getByRole("alert").textContent ?? "", /No available adjustments/);
  assert.equal(view.container.querySelector("form"), null);
});

test("kitchen actions retain ticket IDs, quality reasons, and station print links", () => {
  const statuses: unknown[] = [],
    quality: unknown[] = [];
  const loaded = loadReactModule("src/components/kitchen/KitchenTicketCard.tsx", {
    prompt: () => "Remade after spill",
  });
  const Ticket = loaded.default as React.ComponentType<Record<string, unknown>>;
  const ticket = {
    id: "ticket-1",
    orderId: "order-1",
    orderNumber: 12,
    roundNumber: 2,
    status: "new",
    createdAt: "2026-11-27T08:00:00Z",
    tableName: "Table 1",
    cashierName: "Cashier",
    waiterName: "Waiter",
    note: "No sugar",
    items: [
      {
        id: "tea",
        name: "Tea",
        quantity: 2,
        station: "KITCHEN",
        modifiers: [{ id: "milk", name: "Milk", qty: 1 }],
      },
    ],
    stationMetrics: { KITCHEN: { preparationSeconds: 120, targetMinutes: 5, isLate: false } },
  };
  const view = render(
    <Ticket
      ticket={ticket}
      canUpdateStatus
      onUpdateStatus={(...args: unknown[]) => statuses.push(args)}
      onRecordQuality={(...args: unknown[]) => quality.push(args)}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Bilow" }));
  assert.deepEqual(statuses[0], ["ticket-1", "in_progress"]);
  fireEvent.click(screen.getByRole("button", { name: "Dhammaay" }));
  assert.deepEqual(statuses[1], ["ticket-1", "done"]);
  fireEvent.click(screen.getByRole("button", { name: "REMAKE" }));
  assert.deepEqual(quality[0], ["ticket-1", "REMAKE", "Remade after spill"]);
  assert.match(
    screen.getByRole("link", { name: /Print ticket/ }).getAttribute("href") ?? "",
    /station=KITCHEN/,
  );
  view.rerender(
    <Ticket
      ticket={ticket}
      canUpdateStatus={false}
      onUpdateStatus={() => {}}
      onRecordQuality={() => {}}
    />,
  );
  assert.equal(screen.queryByRole("button", { name: "Bilow" }), null);
  assert.doesNotMatch(
    screen.getByRole("link", { name: /Print ticket/ }).getAttribute("href") ?? "",
    /station=/,
  );
});
