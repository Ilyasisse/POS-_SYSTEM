export type CustomerReturnPath = "/customer" | "/customer/orders";

/** Allow only known customer destinations after Google sign-in. */
export function validateCustomerReturnPath(value: string | null): CustomerReturnPath | null {
  return value === "/customer" || value === "/customer/orders" ? value : null;
}

/** Resolve a validated customer destination on the current request origin. */
export function validateCustomerRedirectUrl(value: string | null, origin: string): URL {
  return new URL(validateCustomerReturnPath(value) ?? "/auth/redirect", origin);
}
