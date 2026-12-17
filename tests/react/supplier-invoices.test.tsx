import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { render, fireEvent, screen, waitFor, loadReactModule } from "./test-utils.mjs";

const recurringFile = "src/app/admin/(suppliers)/supplier-invoices/[id]/RecurringInvoiceCard.tsx";
const recurringProps = {
  invoiceId: "invoice-1",
  eligible: true,
  recurrence: null,
  todayDateKey: "2026-11-27",
  defaultNextRunDate: "2026-12-27",
};

test("creating recurrence retains the invoice and schedule form fields", async () => {
  const loaded = loadReactModule(recurringFile);
  const Card = loaded.default as React.ComponentType<Record<string, unknown>>;
  const view = render(<Card {...recurringProps} />);
  fireEvent.change(screen.getByLabelText("Repeat every"), { target: { value: "2" } });
  fireEvent.change(screen.getByLabelText("Interval"), { target: { value: "WEEK" } });
  fireEvent.submit(view.container.querySelector("form")!);
  await waitFor(() => assert.equal(loaded.actions.length, 1));
  assert.equal(loaded.actions[0].name, "createSupplierInvoiceRecurrenceAction");
  const data = loaded.actions[0].args[0] as FormData;
  assert.equal(data.get("invoiceId"), "invoice-1");
  assert.equal(data.get("recurrenceInterval"), "2");
  assert.equal(data.get("recurrenceUnit"), "WEEK");
  assert.equal(data.get("recurrenceNextRunDate"), "2026-12-27");
  await waitFor(() => assert.equal(loaded.toasts[0]?.tone, "success"));
});

test("active recurrence pauses with the same ID and paused recurrence resumes", async () => {
  const loaded = loadReactModule(recurringFile);
  const Card = loaded.default as React.ComponentType<Record<string, unknown>>;
  const recurrence = {
    id: "recurrence-1",
    interval: 1,
    unit: "MONTH",
    nextRunDate: "2026-12-27",
    isActive: true,
    lastGeneratedAtLabel: null,
    lastError: null,
    lastErrorAtLabel: null,
    pausedAt: null,
    generatedCount: 2,
  };
  const view = render(<Card {...recurringProps} recurrence={recurrence} />);
  fireEvent.click(screen.getByRole("button", { name: "Pause schedule" }));
  await waitFor(() =>
    assert.equal(loaded.actions[0]?.name, "pauseSupplierInvoiceRecurrenceAction"),
  );
  assert.equal((loaded.actions[0].args[0] as FormData).get("recurrenceId"), "recurrence-1");
  await waitFor(() =>
    assert.equal(
      (screen.getByRole("button", { name: "Save schedule" }) as HTMLButtonElement).disabled,
      false,
    ),
  );
  view.rerender(<Card {...recurringProps} recurrence={{ ...recurrence, isActive: false }} />);
  assert.equal(screen.queryByRole("button", { name: "Pause schedule" }), null);
  fireEvent.submit(view.container.querySelector("form")!);
  await waitFor(() =>
    assert.equal(loaded.actions[1]?.name, "resumeSupplierInvoiceRecurrenceAction"),
  );
});

test("ineligible invoices without recurrence retain the empty state", () => {
  const Card = loadReactModule(recurringFile).default as React.ComponentType<
    Record<string, unknown>
  >;
  const view = render(<Card {...recurringProps} eligible={false} />);
  assert.equal(view.container.innerHTML, "");
});

const builderFile =
  "src/app/admin/(suppliers)/supplier-invoices/new/ManualSupplierInvoiceBuilder.tsx";
const supplier = { id: "supplier-1", name: "Supplier One" };
const catalogItems = [
  { id: "tea", name: "Tea", unit: "packet", unitPrice: "1.25" },
  { id: "milk", name: "Milk", unit: "carton", unitPrice: "3.00" },
];
const builderProps = {
  suppliers: [supplier],
  selectedSupplier: supplier,
  catalogItems,
  todayDateKey: "2026-11-27",
  defaultDueDateKey: "2026-12-01",
};

test("invoice item selection retains prices, totals, duplicate prevention, and submitted rows", async () => {
  const loaded = loadReactModule(builderFile);
  const Builder = loaded.default as React.ComponentType<Record<string, unknown>>;
  const view = render(<Builder {...builderProps} />);
  const firstItem = view.container.querySelector('select[name="catalogItemId"]')!;
  fireEvent.change(firstItem, { target: { value: "tea" } });
  const quantity = view.container.querySelector('input[name="quantity"]') as HTMLInputElement;
  const price = view.container.querySelector('input[name="unitPrice"]') as HTMLInputElement;
  assert.equal(price.value, "1.25");
  fireEvent.change(quantity, { target: { value: "2" } });
  assert.ok(screen.getAllByText("$2.50").length > 0);
  fireEvent.click(screen.getByRole("button", { name: /Add item/ }));
  const selects = view.container.querySelectorAll<HTMLSelectElement>(
    'select[name="catalogItemId"]',
  );
  assert.equal(selects.length, 2);
  assert.equal(selects[1].querySelector<HTMLOptionElement>('option[value="tea"]')?.disabled, true);
  fireEvent.change(selects[1], { target: { value: "milk" } });
  fireEvent.submit(view.container.querySelector("form")!);
  await waitFor(() =>
    assert.equal(loaded.actions[0]?.name, "createManualSupplierInvoiceDraftAction"),
  );
  const data = loaded.actions[0].args[0] as FormData;
  assert.equal(data.get("supplierId"), "supplier-1");
  assert.deepEqual(data.getAll("catalogItemId"), ["tea", "milk"]);
  assert.deepEqual(data.getAll("quantity"), ["2", "1"]);
  assert.deepEqual(data.getAll("unitPrice"), ["1.25", "3.00"]);
  await waitFor(() => assert.deepEqual(loaded.navigation.at(-1), ["push", "/saved"]));
});

test("supplier selection keeps navigation and the empty-catalog notice", () => {
  const loaded = loadReactModule(builderFile);
  const Builder = loaded.default as React.ComponentType<Record<string, unknown>>;
  const view = render(<Builder {...builderProps} selectedSupplier={null} catalogItems={[]} />);
  fireEvent.change(screen.getByLabelText("Supplier"), { target: { value: "supplier-1" } });
  assert.deepEqual(loaded.navigation[0], [
    "replace",
    "/admin/supplier-invoices/new?supplier=supplier-1",
  ]);
  view.rerender(<Builder {...builderProps} catalogItems={[]} />);
  assert.ok(screen.getByRole("heading", { name: "No active catalog items" }));
  assert.equal(view.container.querySelector("form"), null);
});
