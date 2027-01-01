// FROZEN (PR #214): old inventory reset may delete frozen procurement or conversion data.
// Restore only after auditing all dependencies and obtaining explicit data-removal approval.
console.error("Inventory reset is paused; see docs/inventory/frozen-features.md.");
process.exitCode = 1;
