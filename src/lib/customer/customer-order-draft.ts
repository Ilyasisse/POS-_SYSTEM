import type {
  CartLine,
  Product,
  SelectedModifierLine,
  StaffSummary,
} from "@/lib/types";

const DRAFT_KEY = "customer-order-draft-v1";
type DraftItem = {
  productId: string;
  quantity: number;
  unitPrice: number;
  modifiers: { optionId: string; qty: number }[];
  assignedBaristaId: string | null;
};
type Draft = {
  version: 1;
  qrTableId?: string;
  items: DraftItem[];
  customerName: string;
  customerPhone: string;
  orderNote: string;
};

function readDraft(): Partial<Draft> | null {
  try {
    const stored = sessionStorage.getItem(DRAFT_KEY);
    if (!stored) return null;
    const parsed: unknown = JSON.parse(stored);
    return parsed && typeof parsed === "object" ? (parsed as Partial<Draft>) : null;
  } catch {
    return null;
  }
}

export function clearCustomerOrderDraft(qrTableId?: string | null) {
  try {
    const draft = readDraft();
    if (qrTableId !== undefined && draft && (draft.qrTableId ?? null) !== qrTableId) return;
    sessionStorage.removeItem(DRAFT_KEY);
    if (!qrTableId) sessionStorage.removeItem("customer-fulfillment-v1");
  } catch {
    // Storage can be disabled by the browser.
  }
}

export function saveCustomerOrderDraft(
  cart: CartLine[],
  customerName: string,
  customerPhone: string,
  orderNote: string,
  qrTableId: string | null = null,
): boolean {
  const draft: Draft = {
    version: 1,
    ...(qrTableId ? { qrTableId } : {}),
    items: cart.map((item) => ({
      productId: item.id,
      quantity: item.quantity,
      unitPrice: Number(item.finalPrice ?? item.price),
      modifiers: item.selectedModifiers.map((modifier) => ({
        optionId: modifier.optionId,
        qty: modifier.qty,
      })),
      assignedBaristaId: item.assignedUserId ?? null,
    })),
    customerName,
    customerPhone,
    orderNote,
  };
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

function validItem(value: unknown): value is DraftItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<DraftItem>;
  return (
    typeof item.productId === "string" &&
    Number.isInteger(item.quantity) &&
    Number(item.quantity) > 0 &&
    Number(item.quantity) <= 99 &&
    typeof item.unitPrice === "number" &&
    Number.isFinite(item.unitPrice) &&
    Array.isArray(item.modifiers) &&
    item.modifiers.every(
      (modifier) =>
        modifier &&
        typeof modifier.optionId === "string" &&
        Number.isInteger(modifier.qty) &&
        modifier.qty > 0 &&
        modifier.qty <= 99,
    ) &&
    (item.assignedBaristaId === null ||
      typeof item.assignedBaristaId === "string")
  );
}

function restoreLine(
  item: DraftItem,
  products: Map<string, Product>,
  baristas: Map<string, StaffSummary>,
): { line: CartLine; repriced: boolean } | null {
  const product = products.get(item.productId);
  if (!product) return null;

  const selectedModifiers: SelectedModifierLine[] = [];
  for (const requested of item.modifiers) {
    const group = product.modifierGroups?.find((candidate) =>
      candidate.options.some((option) => option.id === requested.optionId),
    );
    const option = group?.options.find(
      (candidate) => candidate.id === requested.optionId,
    );
    if (!group || !option) return null;
    selectedModifiers.push({
      groupId: group.id,
      groupName: group.name,
      optionId: option.id,
      optionName: option.name,
      price: Number(option.price),
      qty: requested.qty,
      pronunciationAudioUrl: option.pronunciationAudioUrl ?? null,
    });
  }

  for (const group of product.modifierGroups ?? []) {
    const count = selectedModifiers.filter(
      (modifier) => modifier.groupId === group.id,
    ).length;
    const minimum = group.minSelect ?? (group.required ? 1 : 0);
    const maximum =
      group.maxSelect ?? (group.multiple ? group.options.length : 1);
    if (count < minimum || count > maximum) return null;
  }

  const station = product.category?.station ?? null;
  const selectedBarista = item.assignedBaristaId
    ? baristas.get(item.assignedBaristaId)
    : null;
  if (station === "BARISTA" && !selectedBarista) return null;
  const assignedUserId =
    station === "BARISTA" ? (selectedBarista?.id ?? null) : null;
  const assignedUserName =
    station === "BARISTA" ? (selectedBarista?.fullName ?? null) : null;
  const price = Number(product.price);
  const finalPrice =
    price +
    selectedModifiers.reduce(
      (sum, modifier) => sum + modifier.price * modifier.qty,
      0,
    );
  const cartKey = [
    product.id,
    station ?? "NO_STATION",
    assignedUserId ?? "UNASSIGNED",
    selectedModifiers
      .map((modifier) => `${modifier.optionId}:${modifier.qty}`)
      .sort()
      .join("|"),
  ].join("__");
  return {
    line: {
      cartKey,
      id: product.id,
      name: product.name,
      product,
      price,
      pronunciationAudioUrl: product.pronunciationAudioUrl ?? null,
      finalPrice,
      lineTotal: finalPrice * item.quantity,
      quantity: item.quantity,
      station,
      selectedModifiers,
      assignedUserId,
      assignedUserName,
    },
    repriced: Math.abs(finalPrice - item.unitPrice) > 0.005,
  };
}

export function restoreCustomerOrderDraft(
  products: Product[],
  baristas: StaffSummary[],
  qrTableId: string | null = null,
) {
  const draft = readDraft();
  if (
    draft?.version !== 1 ||
    !Array.isArray(draft.items) ||
    (draft.qrTableId ?? null) !== qrTableId
  ) {
    return null;
  }

  const productMap = new Map(products.map((product) => [product.id, product]));
  const baristaMap = new Map(baristas.map((barista) => [barista.id, barista]));
  const cart: CartLine[] = [];
  let skipped = 0;
  let repriced = 0;
  for (const value of draft.items) {
    const restored = validItem(value)
      ? restoreLine(value, productMap, baristaMap)
      : null;
    if (restored) {
      cart.push(restored.line);
      if (restored.repriced) repriced++;
    } else skipped++;
  }
  return {
    cart,
    customerName:
      typeof draft.customerName === "string" ? draft.customerName : "",
    customerPhone:
      typeof draft.customerPhone === "string" ? draft.customerPhone : "",
    orderNote: typeof draft.orderNote === "string" ? draft.orderNote : "",
    skipped,
    repriced,
  };
}

export function saveCustomerFulfillment(
  orderType: "DINE_IN" | "TAKEOUT",
  tableId: string,
) {
  try {
    sessionStorage.setItem(
      "customer-fulfillment-v1",
      JSON.stringify({ orderType, tableId }),
    );
  } catch {
    /* Storage is optional until OAuth. */
  }
}

export function restoreCustomerFulfillment(): {
  orderType: "DINE_IN" | "TAKEOUT";
  tableId: string;
} | null {
  try {
    const value = JSON.parse(
      sessionStorage.getItem("customer-fulfillment-v1") || "null",
    );
    return value &&
      (value.orderType === "DINE_IN" || value.orderType === "TAKEOUT") &&
      typeof value.tableId === "string"
      ? value
      : null;
  } catch {
    return null;
  }
}
