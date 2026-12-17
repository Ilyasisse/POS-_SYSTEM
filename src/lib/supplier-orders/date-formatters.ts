type SupplierDateStyle = "medium" | "full";

const FORMATTER_CACHE_LIMIT = 32;
const formatters = new Map<string, Intl.DateTimeFormat>();

export function getSupplierDateTimeFormatter(timeZone: string, dateStyle: SupplierDateStyle) {
  const key = dateStyle + ":" + timeZone;
  const cached = formatters.get(key);
  if (cached) {
    formatters.delete(key);
    formatters.set(key, cached);
    return cached;
  }

  const formatter = new Intl.DateTimeFormat("en-US", { timeZone, dateStyle, timeStyle: "short" });
  if (formatters.size >= FORMATTER_CACHE_LIMIT) {
    const oldest = formatters.keys().next().value;
    if (oldest !== undefined) formatters.delete(oldest);
  }
  formatters.set(key, formatter);
  return formatter;
}
