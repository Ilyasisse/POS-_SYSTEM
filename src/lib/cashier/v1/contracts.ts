export type V1OrderSummary = {
  id: string;
  orderNumber: number;
  cashierId: string | null;
  cashierName: string;
  createdAt: string;
  total: string;
  amountDue: string;
  status: string;
  notes: string | null;
  items: Array<{ id: string; name: string; qty: number; modifiers: string[] }>;
};

export type V1ReceiptSummary = {
  id: string;
  amount: string;
  senderName: string | null;
  identifiers: string[];
  reference: string | null;
  transactionAt: string | null;
  receivedAt: string;
  assignedByName: string | null;
  assignedAt: string | null;
  assignedOrder: { id: string; orderNumber: number; cashierName: string } | null;
};

export type V1Workspace = {
  orders: V1OrderSummary[];
  balance: string;
  olderCount: number;
  isOpen: boolean;
  businessDayStart: string;
  businessDayEnd: string;
};
