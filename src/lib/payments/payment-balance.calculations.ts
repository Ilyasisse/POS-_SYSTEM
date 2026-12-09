/** Unrounded balance in the caller's units. Settlement callers keep their existing cent conversion. */
export function calculateOutstandingBalance(total: number, paid: number) {
  return Math.max(0, total - paid);
}
