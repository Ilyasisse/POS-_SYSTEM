import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeSentryError } from "../../src/lib/sentry-data-collection";

test("Sentry retains stack locations while dropping POS request and message data", () => {
  const privateText = "synthetic-private-checkout-reference";
  const sanitized = sanitizeSentryError({
    type: undefined,
    event_id: "event",
    message: privateText,
    request: { url: `https://pos.example/checkout/${privateText}` },
    breadcrumbs: [{ category: "fetch", data: { url: privateText } }],
    user: { id: privateText },
    extra: { checkout: privateText },
    exception: {
      values: [
        {
          type: "Error",
          value: privateText,
          stacktrace: {
            frames: [
              {
                filename: `https://pos.example/_next/static/chunks/page.js?key=${privateText}`,
                function: "checkout",
                lineno: 12,
                colno: 3,
                vars: { reference: privateText },
              },
              { filename: `https://pos.example/table/${privateText}` },
            ],
          },
        },
      ],
    },
  });

  assert.equal(sanitized.event_id, "event");
  assert.equal(
    sanitized.exception?.values?.[0]?.stacktrace?.frames?.[0]?.filename,
    "https://pos.example/_next/static/chunks/page.js",
  );
  assert.equal(sanitized.exception?.values?.[0]?.stacktrace?.frames?.[0]?.lineno, 12);
  assert.ok(!JSON.stringify(sanitized).includes(privateText));
});
