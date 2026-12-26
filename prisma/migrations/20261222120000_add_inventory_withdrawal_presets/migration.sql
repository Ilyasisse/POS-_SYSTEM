ALTER TABLE "InventorySupply"
  ADD COLUMN "withdrawalPresetQuantities" DECIMAL(18, 6)[] NOT NULL DEFAULT ARRAY[]::DECIMAL(18, 6)[];
