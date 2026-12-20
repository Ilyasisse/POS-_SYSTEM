export const supplyPhotoWidths = [128, 384, 768, 1200] as const;
export type SupplyPhotoWidth = (typeof supplyPhotoWidths)[number];

export const maxSupplyPhotoBytes = 4 * 1024 * 1024;
export const supplyPhotoTypes = ["image/jpeg", "image/png", "image/webp"] as const;

export function isSupplyPhotoVersion(value: string | null): value is string {
  return (
    value !== null &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
  );
}

export function supplyPhotoUrl(supplyId: string, version?: string, width?: SupplyPhotoWidth) {
  const path = "/api/inventory/supplies/" + encodeURIComponent(supplyId) + "/photo";
  return version && width ? path + "?v=" + version + "&w=" + width : path;
}
