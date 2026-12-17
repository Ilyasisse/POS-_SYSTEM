const dateTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Nairobi",
  dateStyle: "medium",
  timeStyle: "short",
});
export function v1DateTime(value: string) {
  return dateTimeFormatter.format(new Date(value));
}
