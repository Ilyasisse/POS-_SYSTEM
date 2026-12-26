import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

type SchedulerTransactionOptions = {
  isolationLevel?: Prisma.TransactionIsolationLevel;
  timeout?: number;
};

export type WithSupplierOrderDatabase = <T>(
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
  options?: SchedulerTransactionOptions,
) => Promise<T>;

export async function getSupplierOrderSchedulerDatabase() {
  const [schema] = await prisma.$queryRaw<{ hasCafeteria: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = to_regclass('public."SchedulerLease"')
        AND attname = 'cafeteriaId' AND attnum > 0 AND NOT attisdropped
    ) AS "hasCafeteria"
  `;

  let cafeteriaId: string | null = null;
  if (schema.hasCafeteria) {
    // This scheduler serves the single active cafeteria in the legacy app.
    const cafeterias = await prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM public."Cafeteria" WHERE "isActive" ORDER BY id LIMIT 2
    `;
    if (cafeterias.length !== 1) {
      throw new Error(
        "Supplier scheduling requires exactly one active cafeteria.",
      );
    }
    cafeteriaId = cafeterias[0].id;
  }

  const withDatabase: WithSupplierOrderDatabase = (operation, options) =>
    prisma.$transaction(async (transaction) => {
      if (cafeteriaId !== null) {
        await transaction.$queryRaw`SELECT set_config('app.cafeteria_id', ${cafeteriaId}, true)`;
        await transaction.$executeRaw`SET LOCAL ROLE pos_cafeteria_runtime`;
      }
      return operation(transaction);
    }, options);

  return { cafeteriaId, withDatabase };
}
