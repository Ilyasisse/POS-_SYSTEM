import { getCashierOrderTables } from "@/lib/cashier/tables/table.queries";
import CashierOrderExperience from "@/components/cashier/order/CashierOrderExperience";

type CashierOrderPageProps = {
  searchParams?: Promise<{
    tableId?: string;
  }>;
};

export default async function CashierOrderPage({ searchParams }: CashierOrderPageProps) {
  const params = await searchParams;
  const requestedTableId = params?.tableId?.trim() ?? "";
  const tables = await getCashierOrderTables(requestedTableId);

  return <CashierOrderExperience tables={tables} initialTableId={requestedTableId} />;
}
