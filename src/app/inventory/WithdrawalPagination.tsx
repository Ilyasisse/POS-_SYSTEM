"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { getInventoryWithdrawalPage } from "./actions";
import type { MobileMovement, WithdrawalHistoryPage } from "./mobile-inventory-data";

type Props = {
  date: string;
  initial: WithdrawalHistoryPage;
  children: (movements: MobileMovement[]) => ReactNode;
};

export default function WithdrawalPagination({ date, initial, children }: Props) {
  const [page, setPage] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; retryable: boolean } | null>(null);
  const request = useRef<symbol | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const count = useRef<HTMLParagraphElement>(null);
  const focusCount = useRef(false);

  // Date navigation and refresh unmount this instance, including while a request is pending.
  useLayoutEffect(
    () => () => {
      request.current = null;
    },
    [],
  );

  useLayoutEffect(() => {
    if (!page.hasMore && focusCount.current) {
      focusCount.current = false;
      count.current?.focus({ preventScroll: true });
    }
  }, [page.hasMore]);

  async function loadMore() {
    if (request.current || !page.nextCursor || error?.retryable === false) return;
    const token = Symbol();
    request.current = token;
    setLoading(true);
    setError(null);
    try {
      const result = await getInventoryWithdrawalPage(date, page.nextCursor);
      if (request.current !== token) return;
      if (!result.ok) {
        setError({ message: result.error, retryable: result.retryable });
        return;
      }
      const next = result.page;
      const seen = new Set(page.movements.map(({ id }) => id));
      const appended = next.movements.filter(({ id }) => {
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });
      if (!next.hasMore) focusCount.current = document.activeElement === button.current;
      setPage({ ...next, movements: [...page.movements, ...appended] });
    } catch {
      if (request.current === token) {
        setError({ message: "Could not load more withdrawals.", retryable: true });
      }
    } finally {
      if (request.current === token) {
        request.current = null;
        setLoading(false);
      }
    }
  }

  return (
    <>
      <p ref={count} role="status" tabIndex={-1} className="text-muted-foreground text-sm">
        Showing {page.movements.length} of {page.totalCount}{" "}
        {page.totalCount === 1 ? "withdrawal" : "withdrawals"}
      </p>
      <div aria-busy={loading}>{children(page.movements)}</div>
      {loading && (
        <span role="status" className="sr-only">
          Loading more withdrawals…
        </span>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error.message}
        </p>
      )}
      {page.hasMore && (
        <Button
          ref={button}
          type="button"
          variant="outline"
          className="min-h-11 w-full aria-disabled:cursor-default aria-disabled:opacity-60 sm:w-auto"
          aria-disabled={loading || error?.retryable === false}
          onClick={loadMore}
        >
          {loading ? "Loading…" : error?.retryable ? "Retry loading withdrawals" : "Load more"}
        </Button>
      )}
    </>
  );
}
