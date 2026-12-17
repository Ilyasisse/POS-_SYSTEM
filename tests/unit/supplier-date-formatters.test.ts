import assert from "node:assert/strict";
import test from "node:test";
import { getSupplierDateTimeFormatter } from "../../src/lib/supplier-orders/date-formatters";

test("reuses a formatter only for the same timezone and date style", () => {
  const medium = getSupplierDateTimeFormatter("Africa/Nairobi", "medium");
  assert.equal(getSupplierDateTimeFormatter("Africa/Nairobi", "medium"), medium);
  assert.notEqual(getSupplierDateTimeFormatter("UTC", "medium"), medium);
  assert.notEqual(getSupplierDateTimeFormatter("Africa/Nairobi", "full"), medium);
});

test("matches existing date labels across timezones and daylight-saving boundaries", () => {
  for (const timeZone of ["Africa/Nairobi", "UTC", "Europe/London", "America/New_York"]) {
    for (const dateStyle of ["medium", "full"] as const) {
      const expected = new Intl.DateTimeFormat("en-US", {
        timeZone,
        dateStyle,
        timeStyle: "short",
      });
      for (const value of [
        "2026-03-08T06:59:00Z",
        "2026-03-08T07:01:00Z",
        "2026-11-01T05:59:00Z",
        "2026-11-01T06:01:00Z",
      ]) {
        const date = new Date(value);
        assert.equal(
          getSupplierDateTimeFormatter(timeZone, dateStyle).format(date),
          expected.format(date),
        );
      }
    }
  }
});

test("evicts old formatters while retaining recently used entries", () => {
  const old = getSupplierDateTimeFormatter("UTC", "full");
  const zones = Intl.supportedValuesOf("timeZone")
    .filter((zone) => zone !== "UTC")
    .slice(0, 33);
  for (const zone of zones) getSupplierDateTimeFormatter(zone, "medium");
  assert.notEqual(getSupplierDateTimeFormatter("UTC", "full"), old);
  const current = getSupplierDateTimeFormatter(zones[32], "medium");
  getSupplierDateTimeFormatter(zones[0], "full");
  assert.equal(getSupplierDateTimeFormatter(zones[32], "medium"), current);
});

test("retains errors for invalid timezones without disturbing valid cached values", () => {
  const valid = getSupplierDateTimeFormatter("Africa/Nairobi", "medium");
  assert.throws(() => getSupplierDateTimeFormatter("Invalid/Zone", "medium"), RangeError);
  assert.equal(getSupplierDateTimeFormatter("Africa/Nairobi", "medium"), valid);
});
