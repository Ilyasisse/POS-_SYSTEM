-- PR #214: remove only the guard triggers installed by the optional freeze.
-- Do not reactivate API/cron/UI until schema and restored code are compatible.
BEGIN;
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
    EXECUTE format('DROP TRIGGER IF EXISTS pr214_frozen_row ON public.%I', table_name);
    EXECUTE format('DROP TRIGGER IF EXISTS pr214_frozen_truncate ON public.%I', table_name);
  END LOOP;
END;
$$;
DROP FUNCTION IF EXISTS private.reject_frozen_inventory_feature_write();
COMMIT;
