import "server-only";
import type { Prisma } from "@prisma/client";
import type { SupplierObligation } from "./types";
import { formatSupplierInvoiceNumber } from "@/lib/suppliers/invoice-number";

type Tx = Prisma.TransactionClient;
type HistoricalPayment = {
  id: string;
  supplierPaymentId: string;
  amount: Prisma.Decimal;
  revenueFunded: Prisma.Decimal;
  savingsFunded: Prisma.Decimal;
  supplierName: string;
  paidAt: Date;
  invoiceNumbers: number[];
};

// FROZEN (PR #214): the supplier tables are not exposed in Prisma Client.
// Read only existing linked cash payments and obligations so pausing procurement
// does not erase financial history or incorrectly inflate available cash.
// Both legacy single-tenant and production tenant schemas are supported.
export async function readFrozenSupplierPayments(tx: Tx, dayId: string) {
  return tx.$queryRaw<HistoricalPayment[]>`
    SELECT dcp.id, dcp."supplierPaymentId", dcp.amount,
      dcp."revenueFunded", dcp."savingsFunded", s.name AS "supplierName",
      p."paidAt", ARRAY(
        SELECT DISTINCT i."invoiceNumber"
        FROM public."SupplierPaymentAllocation" a
        JOIN public."SupplierBill" b ON b.id = a."billId"
        JOIN public."SupplierInvoice" i ON i.id = b."invoiceId"
        WHERE a."supplierPaymentId" = p.id
          AND (to_jsonb(p)->>'cafeteriaId') IS NOT DISTINCT FROM (to_jsonb(a)->>'cafeteriaId')
          AND (to_jsonb(p)->>'cafeteriaId') IS NOT DISTINCT FROM (to_jsonb(b)->>'cafeteriaId')
          AND (to_jsonb(p)->>'cafeteriaId') IS NOT DISTINCT FROM (to_jsonb(i)->>'cafeteriaId')
        ORDER BY i."invoiceNumber"
      ) AS "invoiceNumbers"
    FROM public."DailyCashSupplierPayment" dcp
    JOIN public."DailyCashDay" d ON d.id = dcp."dailyCashDayId"
    JOIN public."SupplierPayment" p ON p.id = dcp."supplierPaymentId"
    JOIN public."Supplier" s ON s.id = p."supplierId"
    WHERE d.id = ${dayId}
      AND (to_jsonb(d)->>'cafeteriaId') IS NOT DISTINCT FROM (to_jsonb(dcp)->>'cafeteriaId')
      AND (to_jsonb(d)->>'cafeteriaId') IS NOT DISTINCT FROM (to_jsonb(p)->>'cafeteriaId')
      AND (to_jsonb(d)->>'cafeteriaId') IS NOT DISTINCT FROM (to_jsonb(s)->>'cafeteriaId')
    ORDER BY dcp."createdAt" ASC
  `;
}

export async function readFrozenSupplierObligations(
  tx: Tx,
  dayId: string,
): Promise<SupplierObligation[]> {
  const rows = await tx.$queryRaw<
    Array<
      Omit<SupplierObligation, "invoiceNumber" | "amount"> & {
        invoiceNumber: number;
        amount: Prisma.Decimal;
      }
    >
  >`
    SELECT b.id AS "billId", b."supplierId", s.name AS "supplierName",
      i."invoiceNumber", installment.id AS "installmentId",
      COALESCE(installment."dueDate", b."dueDate") AS "dueDate",
      COALESCE(installment.amount - installment."paidAmount", b."totalAmount" - b."paidAmount") AS amount
    FROM public."DailyCashDay" d
    JOIN public."SupplierBill" b ON
      (to_jsonb(d)->>'cafeteriaId') IS NOT DISTINCT FROM (to_jsonb(b)->>'cafeteriaId')
    JOIN public."Supplier" s ON s.id = b."supplierId"
    JOIN public."SupplierInvoice" i ON i.id = b."invoiceId"
    LEFT JOIN LATERAL (
      SELECT x.id, x."dueDate", x.amount, x."paidAmount"
      FROM public."SupplierInvoiceInstallment" x
      WHERE x."billId" = b.id AND x.status <> 'PAID'
        AND (to_jsonb(b)->>'cafeteriaId') IS NOT DISTINCT FROM (to_jsonb(x)->>'cafeteriaId')
      ORDER BY x."dueDate", x.sequence LIMIT 1
    ) installment ON true
    WHERE d.id = ${dayId} AND b.status IN ('UNPAID','PARTIAL') AND i.status = 'FINALIZED'
      AND (to_jsonb(d)->>'cafeteriaId') IS NOT DISTINCT FROM (to_jsonb(s)->>'cafeteriaId')
      AND (to_jsonb(d)->>'cafeteriaId') IS NOT DISTINCT FROM (to_jsonb(i)->>'cafeteriaId')
      AND (installment.id IS NOT NULL OR NOT EXISTS (
        SELECT 1 FROM public."SupplierInvoiceInstallment" x WHERE x."billId" = b.id
          AND (to_jsonb(b)->>'cafeteriaId') IS NOT DISTINCT FROM (to_jsonb(x)->>'cafeteriaId')
      ))
    ORDER BY "dueDate", "supplierName", i."invoiceNumber", b.id
  `;
  return rows
    .map((row) => ({
      ...row,
      invoiceNumber: formatSupplierInvoiceNumber(row.invoiceNumber),
      amount: Number(row.amount),
    }))
    .filter((row) => row.amount > 0)
    .sort(
      (first, second) =>
        first.dueDate.getTime() - second.dueDate.getTime() ||
        first.supplierName.localeCompare(second.supplierName) ||
        first.invoiceNumber.localeCompare(second.invoiceNumber) ||
        first.billId.localeCompare(second.billId),
    );
}
