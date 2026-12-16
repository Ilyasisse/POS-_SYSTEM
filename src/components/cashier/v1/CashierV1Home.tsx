"use client";
import Link from "next/link";
import { v1DateTime as dateTime } from "./format";
import type { V1Workspace } from "@/lib/cashier/v1/contracts";
import { useV1Polling } from "./useV1Polling";

export default function CashierV1Home({
  initial,
  cashierName,
  older = false,
}: {
  initial: V1Workspace;
  cashierName: string;
  older?: boolean;
}) {
  const { data, error, refresh } = useV1Polling(
    "/api/cashier/v1/orders" + (older ? "?older=1" : ""),
    initial,
    10000,
  );
  return (
    <main className="bg-muted/35 min-h-screen space-y-6 p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{older ? "Older unpaid orders" : "Cashier V1"}</h1>
          <p>{cashierName}</p>
          <p className="text-muted-foreground text-sm">
            {older
              ? "Unpaid orders from previous business days"
              : dateTime(data.businessDayStart) +
                " – " +
                dateTime(data.businessDayEnd) +
                " · Nairobi"}
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          {older ? (
            <Link className="bg-card rounded-xl border px-4 py-3 font-semibold" href="/cashiers/v1">
              Today’s orders
            </Link>
          ) : (
            <Link
              className="bg-card rounded-xl border px-4 py-3 font-semibold"
              href="/cashiers/v1/older"
            >
              Older unpaid orders ({data.olderCount})
            </Link>
          )}
          {data.isOpen ? (
            <Link
              className="rounded-xl bg-emerald-700 px-5 py-3 font-semibold text-white"
              href="/cashiers/v1/order"
            >
              New Order
            </Link>
          ) : (
            <button
              disabled
              className="bg-muted text-muted-foreground rounded-xl px-5 py-3 font-semibold"
            >
              New Order · opens 07:00
            </button>
          )}
        </div>
      </header>
      {!data.isOpen ? (
        <p className="bg-card rounded-xl border p-4">
          New orders are closed from 05:00 to 07:00 Nairobi time. You can still apply payments.
        </p>
      ) : null}
      <section aria-label="Outstanding balance" className="bg-card rounded-2xl border p-5">
        <p className="text-muted-foreground text-sm">
          {older ? "Older outstanding balance" : "Today’s outstanding balance"}
        </p>
        <p className="mt-2 text-3xl font-bold">
          {data.balance === "0.00" ? "$0.00" : "−$" + data.balance.slice(1)}
        </p>
        <p className="text-muted-foreground text-sm">{data.orders.length} unpaid orders</p>
      </section>
      {error ? (
        <div role="alert" className="rounded-xl border border-red-500 p-4">
          {error}{" "}
          <button className="underline" onClick={() => void refresh()}>
            Retry
          </button>
        </div>
      ) : null}
      <section aria-label="Unpaid orders" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data.orders.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6">
            No {older ? "older " : ""}unpaid orders.
          </p>
        ) : null}
        {data.orders.map((order) => (
          <Link
            key={order.id}
            href={
              "/cashiers/v1/orders/" + encodeURIComponent(order.id) + (older ? "?from=older" : "")
            }
            className="bg-card space-y-3 rounded-2xl border p-5 shadow-sm hover:border-emerald-700"
          >
            <div className="flex justify-between gap-3">
              <h2 className="text-lg font-bold">Order #{order.orderNumber}</h2>
              <span className="font-bold">${order.amountDue}</span>
            </div>
            <p className="text-muted-foreground text-sm">{dateTime(order.createdAt)}</p>
            <p>{order.items.map((item) => item.qty + "× " + item.name).join(", ")}</p>
            <p className="text-sm font-semibold text-amber-700 dark:text-amber-400">
              Unpaid · Match payment
            </p>
          </Link>
        ))}
      </section>
    </main>
  );
}
