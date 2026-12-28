import type { UserRole } from "@prisma/client";
import {
  getTodaySupplyDateKey,
  isValidSupplyDateKey,
  resolveSupplyDateKey,
} from "@/lib/supplies/supply-purchases";

function canSelectInventoryDate(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER";
}

export function inventoryDateSelection(
  role: UserRole,
  value: string | string[] | undefined,
  now = new Date(),
) {
  const today = getTodaySupplyDateKey(now);
  const canSelectDate = canSelectInventoryDate(role);
  const selectedDate =
    canSelectDate && typeof value === "string" ? resolveSupplyDateKey(value, now) : today;
  return { today, selectedDate, canSelectDate };
}

export function inventoryDateRange(date: string) {
  if (!isValidSupplyDateKey(date)) throw new Error("Choose a valid inventory date.");
  const start = new Date(`${date}T00:00:00+03:00`);
  return { gte: start, lt: new Date(start.getTime() + 86_400_000) };
}

export function inventoryMovementDate(
  value: FormDataEntryValue | null,
  role: UserRole,
  now = new Date(),
) {
  if (!canSelectInventoryDate(role)) return now;
  const today = getTodaySupplyDateKey(now);
  // Old clients omit the field; an explicitly empty or malformed field is invalid.
  const date = value === null ? today : String(value);
  if (!isValidSupplyDateKey(date) || date > today)
    throw new Error("Choose a valid inventory date that is not in the future.");
  return date === today ? now : new Date(`${date}T12:00:00+03:00`);
}
