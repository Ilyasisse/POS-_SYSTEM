export function getPaymentStatusMessage(paymentStatus?: string) {
  switch (paymentStatus) {
    case "payment_saved":
      return {
        tone: "success" as const,
        message: "The table total has been paid and closed.",
      };
    case "invalid_payment":
      return {
        tone: "error" as const,
        message: "Select a valid table and payment method.",
      };
    case "order_not_open":
      return {
        tone: "error" as const,
        message: "This table no longer has open orders.",
      };
    case "payment_failed":
      return {
        tone: "error" as const,
        message: "The payment could not be saved.",
      };
    default:
      return null;
  }
}

export function getTransferStatusMessage(transferStatus?: string) {
  switch (transferStatus) {
    case "table_moved":
      return {
        tone: "success" as const,
        message: "The open service was moved to the new table.",
      };
    case "table_move_failed":
      return {
        tone: "error" as const,
        message: "The table could not be moved. The destination may now be occupied.",
      };
    default:
      return null;
  }
}

export function getOrderStatusMessage(orderStatus?: string) {
  if (orderStatus === "takeaway_paid") {
    return {
      tone: "success" as const,
      message: "The takeaway order was paid and sent to the kitchen.",
    };
  }
  if (orderStatus === "sent") {
    return {
      tone: "success" as const,
      message: "The table order was sent to the kitchen.",
    };
  }
  return null;
}
