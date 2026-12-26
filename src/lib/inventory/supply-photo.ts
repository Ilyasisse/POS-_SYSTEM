export const supplyPhotoFilenameHeader = "X-Supply-Photo-Filename";

const versionPattern = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const legacyVersion = new RegExp("^" + versionPattern + "$");
const rootKey = new RegExp(
  "^[\\p{L}\\p{M}\\p{N}_.() -]{1,100}--" + versionPattern + "(?:\\.[a-zA-Z0-9]{1,16})?$",
  "u",
);

export function isSupplyPhotoVersion(value: string | null): value is string {
  return value !== null && legacyVersion.test(value);
}

export function isSupplyPhotoKey(value: string | null): value is string {
  return value !== null && (legacyVersion.test(value) || rootKey.test(value));
}

export function createSupplyPhotoKey(filename: string, version: string) {
  const basename = filename.split(/[/\\]/).at(-1)?.normalize("NFC") ?? "";
  const extension = /\.[a-zA-Z0-9]{1,16}$/.exec(basename)?.[0] ?? "";
  const stem = basename
    .slice(0, basename.length - extension.length)
    .replace(/[^\p{L}\p{M}\p{N}_.() -]+/gu, "-")
    .replace(/^[ .-]+|[ .-]+$/g, "");
  const name = Array.from(stem).slice(0, 100).join("") || "supply-photo";
  return name + "--" + version + extension;
}

export function decodeSupplyPhotoHeader(value: string | null) {
  try {
    return value === null ? null : decodeURIComponent(value);
  } catch {
    return null;
  }
}

export function supplyPhotoIfMatch(imageKey: string | null) {
  return '"' + encodeURIComponent(imageKey ?? "none") + '"';
}

export function supplyPhotoUrl(supplyId: string, imageKey?: string) {
  const path = "/api/inventory/supplies/" + encodeURIComponent(supplyId) + "/photo";
  return imageKey ? path + "?v=" + encodeURIComponent(imageKey) : path;
}
