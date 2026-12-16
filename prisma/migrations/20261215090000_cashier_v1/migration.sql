ALTER TABLE "Order"
  ADD COLUMN "isCashierV1" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "v1SubmissionKey" TEXT,
  ADD COLUMN "v1SubmissionHash" TEXT;
CREATE UNIQUE INDEX "Order_v1SubmissionKey_key" ON "Order"("v1SubmissionKey");
CREATE INDEX "Order_isCashierV1_cashierId_status_createdAt_idx"
  ON "Order"("isCashierV1", "cashierId", "status", "createdAt");
ALTER TABLE "Order" ADD CONSTRAINT "Order_cashier_v1_check" CHECK (
  NOT "isCashierV1" OR (
    "cashierId" IS NOT NULL AND "tableId" IS NULL AND "tableCheckId" IS NULL
    AND "type" = 'DINE_IN' AND "v1SubmissionKey" IS NOT NULL AND "v1SubmissionHash" IS NOT NULL
  )
);
ALTER TABLE "MobileMoneyReceipt" ADD COLUMN "assignedOrderId" TEXT;
CREATE UNIQUE INDEX "MobileMoneyReceipt_assignedOrderId_key" ON "MobileMoneyReceipt"("assignedOrderId");
ALTER TABLE "MobileMoneyReceipt" ADD CONSTRAINT "MobileMoneyReceipt_assignedOrderId_fkey"
  FOREIGN KEY ("assignedOrderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MobileMoneyReceipt" ADD CONSTRAINT "MobileMoneyReceipt_v1_assignment_check" CHECK (
  "assignedOrderId" IS NULL OR (
    "status" = 'ASSIGNED' AND "assignedPaymentRequestId" IS NULL
    AND "assignedByUserId" IS NOT NULL AND "assignedAt" IS NOT NULL
  )
);
