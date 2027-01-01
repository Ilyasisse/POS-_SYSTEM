-- PR #214: optional operational freeze, NOT an automatic Prisma migration.
-- Apply ONLY after deployment, scheduler shutdown, backup and owner approval.
-- Rejects direct SQL and API writes without changing data, privileges or foreign keys.
BEGIN;
CREATE SCHEMA IF NOT EXISTS private;
CREATE OR REPLACE FUNCTION private.reject_frozen_inventory_feature_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Feature paused: %.% cannot be modified', TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = '55000';
END;
$$;
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'DailyCashSupplierPayment',
    'InventoryCountLine',
    'InventoryCountSession',
    'InventoryUnitConversion',
    'RecipeIngredient',
    'RecipeVersion',
    'Supplier',
    'SupplierBill',
    'SupplierCatalogItem',
    'SupplierInvoice',
    'SupplierInvoiceInstallment',
    'SupplierInvoiceItem',
    'SupplierInvoiceRecurrence',
    'SupplierInvoiceRecurrenceItem',
    'SupplierOrderResponseItem',
    'SupplierOrderRun',
    'SupplierOrderRunRecipient',
    'SupplierOrderSchedule',
    'SupplierOrderScheduleRecipient',
    'SupplierOrderWhatsAppDelivery',
    'SupplierPayment',
    'SupplierPaymentAllocation',
    'SupplierPurchaseOrder',
    'SupplierPurchaseOrderItem',
    'SupplierReceiving',
    'SupplierReceivingItem'
  ] LOOP
    IF to_regclass(format('public.%I', table_name)) IS NULL THEN
      RAISE EXCEPTION 'Missing expected frozen table: %', table_name;
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS pr214_frozen_row ON public.%I', table_name);
    EXECUTE format('DROP TRIGGER IF EXISTS pr214_frozen_truncate ON public.%I', table_name);
    EXECUTE format('CREATE TRIGGER pr214_frozen_row BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION private.reject_frozen_inventory_feature_write()', table_name);
    EXECUTE format('CREATE TRIGGER pr214_frozen_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION private.reject_frozen_inventory_feature_write()', table_name);
  END LOOP;
END;
$$;
COMMIT;
