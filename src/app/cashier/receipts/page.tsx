import CashierReceipts from "@/components/cashier/receipts/CashierReceipts";
import { getPaidOrderReceipts } from "@/lib/cashier/receipts/receipts.queries";

export default async function CashierReceiptsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; scope?: string }>;
}) {
  return <CashierReceipts data={await getPaidOrderReceipts(searchParams)} />;
}
