import CashierDashboard from "@/components/cashier/dashboard/CashierDashboard";
import {
  getCashierDashboard,
  type CashierPageProps,
} from "@/lib/cashier/dashboard/dashboard.service";

export default async function CashierPage({ searchParams }: CashierPageProps) {
  const dashboard = await getCashierDashboard(searchParams);
  return <CashierDashboard data={dashboard} />;
}
