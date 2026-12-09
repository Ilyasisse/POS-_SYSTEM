import "server-only";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/require-permission";
import {
  formatCashierBusinessDayRange,
  getCashierBusinessDayRange,
} from "@/lib/cashier/cashier-business-day";
import { groupCashierOpenOrders } from "@/lib/cashier/tables/table-checks";
import { canShowEqualBillSplit } from "@/lib/payments/equal-bill-split-flag";
import { calculateOutstandingBalance } from "@/lib/payments/payment-balance.calculations";
import {
  getPaymentStatusMessage,
  getTransferStatusMessage,
  getOrderStatusMessage,
} from "@/lib/cashier/shared/cashier-status-messages";
import { getCashierDashboardTables } from "./dashboard.queries";

export type CashierPageProps = {
  searchParams?: Promise<{
    paymentStatus?: string;
    orderStatus?: string;
    transferStatus?: string;
  }>;
};

export async function getCashierDashboard(searchParams: CashierPageProps["searchParams"]) {
  const { start: businessDayStart, end: businessDayEnd } = getCashierBusinessDayRange();
  const businessDayLabel = formatCashierBusinessDayRange(businessDayStart, businessDayEnd);

  // Resolve URL state with auth, but keep protected table reads after auth.
  const [currentUser, params] = await Promise.all([
    requirePermission(PERMISSIONS.ORDER_MANAGE),
    searchParams,
  ]);
  const showEqualSplit = await canShowEqualBillSplit(currentUser);
  const paymentNotice = getPaymentStatusMessage(params?.paymentStatus);
  const transferNotice = getTransferStatusMessage(params?.transferStatus);
  const orderNotice = getOrderStatusMessage(params?.orderStatus);
  const notice = paymentNotice ?? transferNotice ?? orderNotice;

  const [tables, availableTables] = await getCashierDashboardTables();

  const openChecksByTable = new Map(
    tables.map((table) => [
      table.id,
      groupCashierOpenOrders(
        table.orders.map((order) => ({
          id: order.id,
          orderNumber: order.orderNumber,
          tableCheckId: order.tableCheckId,
          tableCheckRound: order.tableCheckRound,
          tableCheck: order.tableCheck,
          total: calculateOutstandingBalance(
            Number(order.total),
            order.payments.reduce((paid, payment) => paid + Number(payment.amountPaid), 0),
          ),
          createdAt: order.createdAt,
          cashierName: order.cashier?.fullName ?? null,
          items: order.orderItems,
        })),
      ),
    ]),
  );
  const tableTotals = new Map(
    [...openChecksByTable].map(([tableId, checks]) => [
      tableId,
      checks.reduce((sum, check) => sum + check.total, 0),
    ]),
  );
  return {
    tableTotals,
    currentUser,
    businessDayLabel,
    showEqualSplit,
    notice,
    tables,
    availableTables,
    openChecksByTable,
  };
}
