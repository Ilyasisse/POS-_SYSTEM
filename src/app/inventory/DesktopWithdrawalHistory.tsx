"use client";

import WithdrawalPagination from "./WithdrawalPagination";
import type { WithdrawalHistoryPage } from "./mobile-inventory-data";

export default function DesktopWithdrawalHistory({
  date,
  initial,
}: {
  date: string;
  initial: WithdrawalHistoryPage;
}) {
  return (
    <section className="border-border bg-card/88 space-y-3 rounded-3xl border p-4 shadow-[0_22px_65px_rgba(44,28,17,0.12)] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-foreground text-lg font-bold">Recent Taken</h2>
        <span className="text-muted-foreground text-sm">{date}</span>
      </div>

      <WithdrawalPagination date={date} initial={initial}>
        {(movements) => (
          <div className="space-y-2">
            {movements.length === 0 ? (
              <div className="border-border text-muted-foreground rounded-xl border border-dashed p-5 text-center text-sm">
                No supplies taken on this date.
              </div>
            ) : (
              movements.map((movement) => (
                <div
                  key={movement.id}
                  className="border-border bg-muted/50 min-w-0 rounded-xl border p-3"
                >
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="wrap-break-words text-foreground text-sm font-semibold">
                        {movement.name}
                      </p>
                      <p className="text-muted-foreground mt-1 text-xs">
                        {new Date(movement.occurredAt).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                          timeZone: "Africa/Nairobi",
                        })}
                      </p>
                    </div>
                    <span className="max-w-[45%] shrink-0 rounded-full bg-red-50 px-2.5 py-1 text-right text-xs font-bold text-red-700 dark:bg-red-950/40 dark:text-red-300">
                      {movement.desktopQuantityLabel}
                    </span>
                  </div>
                  {movement.note ? (
                    <p className="wrap-break-words text-muted-foreground mt-2 text-xs">
                      {movement.note}
                    </p>
                  ) : null}
                </div>
              ))
            )}
          </div>
        )}
      </WithdrawalPagination>
    </section>
  );
}
