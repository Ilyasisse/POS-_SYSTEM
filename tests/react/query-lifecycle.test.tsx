import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, json, loadReactModule, render, screen, waitFor } from "./test-utils.mjs";

const clients: QueryClient[] = [];
afterEach(() => {
  for (const client of clients.splice(0)) client.clear();
});
function QueryWrapper({ children }: { children: React.ReactNode }) {
  const [client] = React.useState(() => {
    const value = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    clients.push(value);
    return value;
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

test("customer catalog starts its independent reads together and cancels them on unmount", async () => {
  const requests: Array<{ url: string; signal: AbortSignal }> = [];
  const loaded = loadReactModule("src/hooks/customer/useCustomerOrderData.ts", {
    expose: ["useCustomerOrderData"],
    fetch: (url: string, { signal }: { signal: AbortSignal }) => {
      requests.push({ url, signal });
      return new Promise(() => {});
    },
  });
  const useData = loaded.exposed.useCustomerOrderData as () => { loading: boolean };
  function Catalog() {
    const data = useData();
    return <p>{data.loading ? "Loading" : "Ready"}</p>;
  }
  const view = render(<Catalog />, { wrapper: QueryWrapper });
  await waitFor(() => assert.equal(requests.length, 3));
  assert.deepEqual(requests.map((r) => r.url).sort(), [
    "/api/GET/Category",
    "/api/GET/Product/all",
    "/api/public/baristas",
  ]);
  view.unmount();
  assert.ok(requests.every((request) => request.signal.aborted));
});

test("a failed catalog read exposes an actionable error without retrying", async () => {
  let reads = 0;
  const loaded = loadReactModule("src/hooks/customer/useCustomerOrderData.ts", {
    expose: ["useCustomerOrderData"],
    fetch: async () => {
      reads++;
      return json({}, false);
    },
  });
  const useData = loaded.exposed.useCustomerOrderData as () => { error: string | null };
  function Catalog() {
    const data = useData();
    return <p role="alert">{data.error}</p>;
  }
  render(<Catalog />, { wrapper: QueryWrapper });
  await screen.findByText("The ordering menu is unavailable. Please refresh and try again.");
  assert.equal(reads, 3);
});

test("saving cashier availability cancels a stale initial read", async () => {
  let finishRead: (value: ReturnType<typeof json>) => void = () => {};
  let readSignal: AbortSignal | undefined;
  const loaded = loadReactModule("src/components/staff/layout/CashierAvailability.tsx", {
    fetch: (_url: string, options: RequestInit) => {
      if (options.method === "PATCH") return Promise.resolve(json({}));
      readSignal = options.signal as AbortSignal;
      return new Promise((resolve) => {
        finishRead = resolve;
      });
    },
  });
  const Availability = loaded.default as React.ComponentType;
  render(<Availability />, { wrapper: QueryWrapper });
  await waitFor(() => assert.ok(readSignal));
  fireEvent.change(screen.getByLabelText("Cashier availability"), { target: { value: "BUSY" } });
  await waitFor(() =>
    assert.equal(
      (screen.getByLabelText("Cashier availability") as HTMLSelectElement).value,
      "BUSY",
    ),
  );
  assert.equal(readSignal?.aborted, true);
  await act(async () => {
    finishRead(json({ availability: "AVAILABLE" }));
  });
  assert.equal((screen.getByLabelText("Cashier availability") as HTMLSelectElement).value, "BUSY");
});
