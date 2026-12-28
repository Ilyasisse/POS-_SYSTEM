import DashboardCard from "./UI Cards/DashboardCard";
import SalesChartCard from "./UI Cards/SalesChartCard";
import StatePillCard from "./UI Cards/StatePillCard";
import {
  ArrowRight,
  ChartNoAxesCombined,
  Check,
  ClipboardList,
  Coffee,
  DollarSign,
  MessageCircle,
  Package,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  TriangleAlert,
  Users,
} from "lucide-react";
import StatusRowCard from "./UI Cards/StatusRowCard";
import Link from "next/link";
import ActivityItemCard from "./UI Cards/ActivityItemCard";
import { formatTime } from "@/lib/admin/helper/formartTime";
import { formatMoney } from "@/lib/admin/helper/formatMoney";

type StatusProps = {
  recentOrders: {
    id: string;
    orderNumber: number;
    createdAt: Date;
  }[];
  recentProducts: {
    id: string;
    name: string;
    updatedAt: Date;
  }[];
  recentMovements: {
    id: string;
    itemName: string;
    quantityAfter: number | null;
    affectsStock: boolean;
    createdAt: Date;
  }[];
  chartPoints: {
    label: string;
    value: number;
  }[];
  totalSales: number;
  totalOrder: number;
  averageOrderValue: number;
  newCustomers: number;
};

export default function Status({
  recentOrders,
  recentProducts,
  recentMovements,
  chartPoints,
  totalSales,
  totalOrder: totalOrders,
  averageOrderValue,
  newCustomers,
}: StatusProps) {
  const activityItems = [
    // Converts recent orders into activity rows.
    ...recentOrders.map((order) => ({
      id: `order-${order.id}`,
      icon: ReceiptText,
      text: `New order #${order.orderNumber} created`,
      time: formatTime(order.createdAt),
      tone: "blue" as const,
      date: order.createdAt,
      urgent: false,
    })),
    // Converts recently updated products into activity rows.
    ...recentProducts.map((product) => ({
      id: `product-${product.id}`,
      icon: ChartNoAxesCombined,
      text: `Product "${product.name}" updated`,
      time: formatTime(product.updatedAt),
      tone: "green" as const,
      date: product.updatedAt,
      urgent: false,
    })),
    // Converts recent inventory movements into activity rows.
    ...recentMovements.map((movement) => ({
      id: `movement-${movement.id}`,
      icon: TriangleAlert,
      text: movement.affectsStock
        ? `Inventory adjusted for ${movement.itemName}`
        : `Usage recorded for ${movement.itemName}`,
      time: formatTime(movement.createdAt),
      tone: "orange" as const,
      date: movement.createdAt,
      urgent: movement.quantityAfter !== null && movement.quantityAfter <= 5,
    })),
  ] // Sorts all activity rows by most recent first.
    .sort((first, second) => second.date.getTime() - first.date.getTime())
    // Limits the visible feed so the card stays compact.
    .slice(0, 5);

  return (
    <section className="grid gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(22rem,0.85fr)] 2xl:grid-cols-[minmax(0,1.25fr)_minmax(22rem,0.8fr)_minmax(22rem,0.8fr)]">
      <DashboardCard
        title="Sales Overview"
        icon={ChartNoAxesCombined}
        action={
          <span className="border-border text-foreground rounded-xl border px-3 py-2 text-sm font-bold">
            This Week
          </span>
        }
      >
        <SalesChartCard points={chartPoints} />
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatePillCard
            icon={DollarSign}
            label="Total Sales"
            value={formatMoney(totalSales)}
            tone="blue"
          />
          <StatePillCard
            icon={ReceiptText}
            label="Total Orders"
            value={totalOrders}
            tone="green"
          />
          <StatePillCard
            icon={Package}
            label="Avg. Order Value"
            value={formatMoney(averageOrderValue)}
            tone="purple"
          />
          <StatePillCard
            icon={Users}
            label="New Customers"
            value={newCustomers}
            tone="orange"
          />
        </div>
      </DashboardCard>

      <DashboardCard title="Recent Activity" icon={RotateCcw}>
        <div className="space-y-1">
          {activityItems.length === 0 ? (
            <div className="border-border text-muted-foreground rounded-xl border border-dashed p-6 text-center text-sm font-medium">
              No recent activity yet.
            </div>
          ) : (
            activityItems.map((item) => (
              <ActivityItemCard
                key={item.id}
                icon={item.icon}
                text={item.text}
                time={item.time}
                tone={item.tone}
                urgent={item.urgent}
              />
            ))
          )}
        </div>
        <Link
          prefetch={false}
          href="/admin/orders"
          className="border-border mt-4 inline-flex items-center gap-2 border-t pt-4 text-sm font-black text-blue-600 hover:text-blue-700 dark:text-blue-300 dark:hover:text-blue-300"
        >
          View all activity
          <ArrowRight className="size-4" />
        </Link>
      </DashboardCard>

      <DashboardCard title="System Status" icon={ShieldCheck}>
        <div className="space-y-3">
          <StatusRowCard icon={Coffee} label="POS System" status="Online" />
          <StatusRowCard
            icon={ClipboardList}
            label="Database"
            status="Healthy"
          />
          <StatusRowCard
            icon={MessageCircle}
            label="WhatsApp Alerts"
            status="Connected"
          />
          {/* REVIEW: Backup status is display-only until backup metadata is stored. */}
          <StatusRowCard icon={RotateCcw} label="Last Backup" status="Today" />
        </div>
        <div className="mt-4 flex items-center gap-3 rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-4 text-sm font-black text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
          <Check className="size-4" />
          System is running smoothly
        </div>
      </DashboardCard>
    </section>
  );
}
