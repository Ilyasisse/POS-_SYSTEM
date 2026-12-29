import "server-only";

import { Prisma, type CanonicalUnit } from "@prisma/client";
import type { WithdrawalHistoryPage } from "@/app/inventory/mobile-inventory-data";
import { getTodaySupplyDateKey } from "@/lib/supplies/supply-purchases";
import { inventoryDateRange } from "./movement-date";
import { supplyMovementDisplay, supplyQuantityLabel } from "./supply-units";

const pageSize = 12;
const maxCursorLength = 4096;

type WithdrawalCursor = {
  id: string;
  occurredAt: Date;
  createdAt: Date;
};

type WithdrawalRow = WithdrawalCursor & {
  supplyId: string | null;
  imageKey: string | null;
  unit: string | null;
  itemName: string;
  delta: Prisma.Decimal;
  canonicalUnit: CanonicalUnit | null;
  note: string | null;
};

function parseTimestamp(value: unknown) {
  if (typeof value !== "string" || value.length !== 24) return null;
  const timestamp = new Date(value);
  return Number.isFinite(timestamp.getTime()) && timestamp.toISOString() === value
    ? timestamp
    : null;
}

export function parseWithdrawalCursor(value: unknown, date: string): WithdrawalCursor | null {
  if (
    typeof value !== "string" ||
    value.length > maxCursorLength ||
    !/^[A-Za-z0-9_-]+$/.test(value)
  )
    return null;

  try {
    const decoded = Buffer.from(value, "base64url");
    if (decoded.toString("base64url") !== value) return null;
    const payload: unknown = JSON.parse(decoded.toString("utf8"));
    if (!Array.isArray(payload) || payload.length !== 4 || payload[0] !== date) return null;
    const [, occurredAtText, createdAtText, id] = payload;
    const occurredAt = parseTimestamp(occurredAtText);
    const createdAt = parseTimestamp(createdAtText);
    const range = inventoryDateRange(date);
    if (
      typeof id !== "string" ||
      !id.trim() ||
      id.includes("\0") ||
      !occurredAt ||
      !createdAt ||
      occurredAt < range.gte ||
      occurredAt >= range.lt
    )
      return null;
    return { id, occurredAt, createdAt };
  } catch {
    return null;
  }
}

/** The caller sets transaction-local cafeteria context before reading the page and count. */
export async function readWithdrawalHistory(
  tx: Prisma.TransactionClient,
  cafeteriaId: string | null,
  date: string,
  cursor?: WithdrawalCursor,
): Promise<WithdrawalHistoryPage> {
  const range = inventoryDateRange(date);
  const scope =
    cafeteriaId === null
      ? Prisma.empty
      : Prisma.sql`
      AND (
        to_jsonb(s)->>'cafeteriaId' = ${cafeteriaId}
        OR (m."supplyId" IS NULL AND to_jsonb(m)->>'cafeteriaId' = ${cafeteriaId})
      )
    `;
  const matching = Prisma.sql`
    FROM public."InventoryMovement" m
    LEFT JOIN public."InventorySupply" s ON s.id = m."supplyId"
    WHERE m."itemType" = 'Supply' AND m.delta < 0 AND m.reason = 'TAKEN'
      AND m."occurredAt" >= ${range.gte} AND m."occurredAt" < ${range.lt}
      ${scope}
  `;
  const older = cursor
    ? Prisma.sql`
      AND (m."occurredAt", m."createdAt", m.id) <
          (${cursor.occurredAt}, ${cursor.createdAt}, ${cursor.id})
    `
    : Prisma.empty;
  const [rows, [count]] = await Promise.all([
    tx.$queryRaw<WithdrawalRow[]>`
      SELECT m.id, m."supplyId", m."itemName", m.delta, m."canonicalUnit"::text,
             m.note, m."occurredAt", m."createdAt", s.unit, s."imageKey"
      ${matching}
      ${older}
      ORDER BY m."occurredAt" DESC, m."createdAt" DESC, m.id DESC
      LIMIT ${pageSize + 1}
    `,
    tx.$queryRaw<{ total: bigint }[]>`SELECT count(*) AS total ${matching}`,
  ]);
  const page = rows.slice(0, pageSize);
  const last = page.at(-1);
  const hasMore = rows.length > pageSize;
  return {
    movements: page.map((row) => {
      const display = supplyMovementDisplay({
        ...row,
        supply: row.unit === null ? null : { unit: row.unit },
      });
      const hasTime =
        getTodaySupplyDateKey(row.createdAt) === getTodaySupplyDateKey(row.occurredAt);
      return {
        id: row.id,
        supplyId: row.supplyId,
        imageKey: row.imageKey,
        name: display.name,
        quantityLabel: [display.quantity.replace(/^-/, "−"), display.unit]
          .filter(Boolean)
          .join(" "),
        desktopQuantityLabel: supplyQuantityLabel(display.quantity, display.unit),
        occurredAt: row.occurredAt.toISOString(),
        timeLabel: row.occurredAt.toLocaleString("en-GB", {
          month: "short",
          day: "numeric",
          ...(hasTime && { hour: "2-digit", minute: "2-digit" }),
          timeZone: "Africa/Nairobi",
        }),
        note: row.note,
      };
    }),
    totalCount: Number(count.total),
    hasMore,
    nextCursor:
      hasMore && last
        ? Buffer.from(JSON.stringify([date, last.occurredAt, last.createdAt, last.id])).toString(
            "base64url",
          )
        : null,
  };
}
