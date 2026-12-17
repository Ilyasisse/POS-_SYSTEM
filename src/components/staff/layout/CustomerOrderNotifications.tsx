"use client";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
type Notification = {
  id: string;
  newValue: {
    orderNumber?: number;
    destination?: string;
  };
};
export default function CustomerOrderNotifications({
  waiter,
  manager = false,
}: {
  waiter: boolean;
  manager?: boolean;
}) {
  const { data, error: queryError } = useQuery({
    queryKey: ["customer-order-notifications", waiter, manager],
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/staff/customer-order-notifications", {
        cache: "no-store",
        signal,
      });
      if (!response.ok)
        throw new Error("Customer order notifications are unavailable. Check the order board.");
      return response.json() as Promise<{
        notifications: Notification[];
        paymentReview?: {
          checkouts: number;
          receipts: number;
        };
      }>;
    },
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
    gcTime: 0,
  });
  const items = data?.notifications ?? [];
  const paymentReview = data?.paymentReview ?? { checkouts: 0, receipts: 0 };
  const error = queryError?.message ?? "";
  if (!items.length && !error && !paymentReview.checkouts && !paymentReview.receipts) return null;
  return (
    <aside
      aria-label="Customer order notifications"
      aria-live="polite"
      className="border-b bg-amber-50 p-3 text-sm text-stone-900"
    >
      {error ? <p role="alert">{error}</p> : null}
      {manager && (paymentReview.checkouts > 0 || paymentReview.receipts > 0) ? (
        <p>
          Payment review needed: {paymentReview.checkouts} customer checkouts ·{" "}
          {paymentReview.receipts} unassigned or unparsed receipts.{" "}
          <Link prefetch={false} href="/admin/payment-review" className="underline">
            Review payments
          </Link>
        </p>
      ) : null}
      {items.map((item) => (
        <p key={item.id}>
          New paid customer order #{item.newValue.orderNumber} · {item.newValue.destination}.{" "}
          <Link
            prefetch={false}
            href={waiter ? "/waiter" : "/cashiers/customer-checkouts"}
            className="underline"
          >
            View orders
          </Link>
        </p>
      ))}
    </aside>
  );
}
