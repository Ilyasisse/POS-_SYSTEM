import { Prisma } from "@prisma/client";
import {
  getSupplierOrderSchedulerDatabase,
  type WithSupplierOrderDatabase,
} from "./scheduler-database";
import { processScheduledSupplierOrders } from "./service";
import {
  executeWithSupplierOrderSchedulerLease,
  SUPPLIER_ORDER_SCHEDULER_LEASE_KEY,
  type SchedulerLeaseOperations,
} from "./scheduler-lease";
import { isWhatsAppEnabled } from "./whatsapp";

export async function executeExclusiveSupplierOrderSchedulerOperation<T>(
  process: (withDatabase: WithSupplierOrderDatabase) => Promise<T>,
) {
  const { cafeteriaId, withDatabase } =
    await getSupplierOrderSchedulerDatabase();
  const key =
    cafeteriaId === null
      ? SUPPLIER_ORDER_SCHEDULER_LEASE_KEY
      : cafeteriaId + ":" + SUPPLIER_ORDER_SCHEDULER_LEASE_KEY;
  const lease: SchedulerLeaseOperations = {
    async tryAcquire({ key, ownerToken, leaseDurationMs }) {
      const leaseDurationSeconds = Math.ceil(leaseDurationMs / 1000);
      const rows = await withDatabase((transaction) =>
        transaction.$queryRaw<Array<{ ownerToken: string }>>(
          Prisma.sql`
        INSERT INTO "SchedulerLease" (
          "key",
          "ownerToken",
          "expiresAt",
          "createdAt",
          "updatedAt"
        )
        VALUES (
          ${key},
          ${ownerToken},
          CURRENT_TIMESTAMP + (${leaseDurationSeconds} * INTERVAL '1 second'),
          CURRENT_TIMESTAMP,
          CURRENT_TIMESTAMP
        )
        ON CONFLICT ("key") DO UPDATE
        SET
          "ownerToken" = EXCLUDED."ownerToken",
          "expiresAt" = EXCLUDED."expiresAt",
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "SchedulerLease"."expiresAt" <= CURRENT_TIMESTAMP
        RETURNING "ownerToken"
      `,
        ),
      );
      return rows[0]?.ownerToken === ownerToken;
    },

    async release({ key, ownerToken }) {
      await withDatabase((transaction) =>
        transaction.schedulerLease.deleteMany({
          where: { key, ownerToken },
        }),
      );
    },
  };

  return executeWithSupplierOrderSchedulerLease({
    lease,
    key,
    process: () => process(withDatabase),
  });
}

// This lease prevents concurrent sends. It cannot provide absolute exactly-once
// delivery if Twilio accepts a message immediately before the process exits.
export async function runSupplierOrderScheduler() {
  const execution = await executeExclusiveSupplierOrderSchedulerOperation(
    processScheduledSupplierOrders,
  );
  if (execution.alreadyRunning) {
    return {
      enabled: isWhatsAppEnabled(),
      alreadyRunning: true as const,
    };
  }
  return {
    ...execution.result,
    alreadyRunning: false as const,
  };
}
