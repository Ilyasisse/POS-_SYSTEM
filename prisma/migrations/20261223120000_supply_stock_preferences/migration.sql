ALTER TABLE "InventorySupply"
  ADD COLUMN "trackStock" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "lowStockAlertsEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "trackingRevision" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "InventorySupply_tracking_preferences_check"
    CHECK ("trackStock" OR (NOT "lowStockAlertsEnabled" AND "inventoryAlertStatus" = 'OK'));

ALTER TABLE "InventoryMovement"
  ADD COLUMN "affectsStock" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "actorUserId" TEXT,
  ADD COLUMN "sourceId" TEXT,
  ALTER COLUMN "quantityBefore" DROP NOT NULL,
  ALTER COLUMN "quantityAfter" DROP NOT NULL,
  ADD CONSTRAINT "InventoryMovement_balance_check"
    CHECK (("affectsStock" AND "quantityBefore" IS NOT NULL AND "quantityAfter" IS NOT NULL)
      OR (NOT "affectsStock" AND "quantityBefore" IS NULL AND "quantityAfter" IS NULL)),
  ADD CONSTRAINT "InventoryMovement_actorUserId_fkey"
    FOREIGN KEY ("actorUserId") REFERENCES "Staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "InventoryMovement_actorUserId_idx" ON "InventoryMovement"("actorUserId");

ALTER TABLE "InventoryCountLine"
  ADD COLUMN "supplyTrackingRevision" INTEGER NOT NULL DEFAULT 0;
