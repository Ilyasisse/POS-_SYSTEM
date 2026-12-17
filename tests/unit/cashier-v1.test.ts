import assert from "node:assert/strict";
import test from "node:test";
import {
  amountCents,
  assertV1OrderAccess,
  getV1BusinessDay,
  outstandingCents,
  submissionHash,
  v1SubmissionSchema,
  type V1Actor,
} from "../../src/lib/cashier/v1/domain";

const cashier: V1Actor = { id: "cashier-a", fullName: "Cashier A", role: "CASHIER" };
test("V1 uses Nairobi 07:00 inclusive to next-day 05:00 exclusive", () => {
  for (const [instant, open] of [
    ["2026-12-15T04:59:59+03:00", true],
    ["2026-12-15T05:00:00+03:00", false],
    ["2026-12-15T06:59:59+03:00", false],
    ["2026-12-15T07:00:00+03:00", true],
    ["2026-12-15T23:59:59+03:00", true],
    ["2026-12-16T00:00:00+03:00", true],
  ] as const)
    assert.equal(getV1BusinessDay(new Date(instant)).isOpen, open, instant);
  const day = getV1BusinessDay(new Date("2026-12-16T04:30:00+03:00"));
  assert.equal(day.start.toISOString(), "2026-12-15T04:00:00.000Z");
  assert.equal(day.end.toISOString(), "2026-12-16T02:00:00.000Z");
});
test("V1 computes exact cents and outstanding balances", () => {
  assert.equal(amountCents("5.20"), 520);
  assert.equal(outstandingCents({ total: "8.20", payments: [{ amountPaid: "5.20" }] }), 300);
  assert.equal(outstandingCents({ total: "3.00", payments: [{ amountPaid: "3.00" }] }), 0);
  assert.throws(() => amountCents("5.201"), /Invalid monetary/);
});
test("cashiers are scoped to their orders while management can correct across cashiers", () => {
  assert.doesNotThrow(() => assertV1OrderAccess(cashier, { cashierId: cashier.id }));
  assert.throws(() => assertV1OrderAccess(cashier, { cashierId: "cashier-b" }), /another cashier/);
  assert.throws(
    () => assertV1OrderAccess({ ...cashier, role: "WAITER" }, { cashierId: cashier.id }),
    /another cashier/,
  );
  assert.doesNotThrow(() =>
    assertV1OrderAccess({ ...cashier, role: "MANAGER" }, { cashierId: "cashier-b" }),
  );
});
test("submission validation rejects invalid quantities and binds retries to normalized content", () => {
  const input = {
    submissionKey: "c639f416-7596-4ccf-b98d-5f184dbbe6ad",
    notes: " tea ",
    items: [{ productId: "tea", qty: 1 }],
  };
  const first = v1SubmissionSchema.parse(input);
  assert.equal(first.notes, "tea");
  assert.equal(
    submissionHash(first),
    submissionHash(v1SubmissionSchema.parse({ ...input, notes: "tea" })),
  );
  assert.notEqual(
    submissionHash(first),
    submissionHash(v1SubmissionSchema.parse({ ...input, items: [{ productId: "tea", qty: 2 }] })),
  );
  for (const qty of [0, -1, 1.5, Infinity])
    assert.equal(
      v1SubmissionSchema.safeParse({ ...input, items: [{ productId: "tea", qty }] }).success,
      false,
    );
});
