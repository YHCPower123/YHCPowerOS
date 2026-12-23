export const maxProductImageBytes = 360_000;
export type ProductImageKind = "angle" | "three-view" | "detail";
export type ProductImage = Readonly<{kind: ProductImageKind; sha256: string; bytes: number}>;
export interface ProductImageSource {
  manifest(productId: string): Promise<unknown>;
  read(image: ProductImage): Promise<Blob>;
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function image(value: unknown): value is ProductImage {
  return record(value) && (value.kind === "angle" || value.kind === "three-view" || value.kind === "detail")
    && typeof value.sha256 === "string" && /^[0-9a-f]{64}$/.test(value.sha256)
    && typeof value.bytes === "number" && Number.isSafeInteger(value.bytes)
    && value.bytes > 0 && value.bytes <= maxProductImageBytes;
}

export function parseProductGallery(value: unknown, productId: string, configurationVersion: string): readonly ProductImage[] {
  if (value === null) return [];
  if (!record(value) || value.schemaVersion !== 1 || value.productId !== productId
      || value.configurationVersion !== configurationVersion || !Array.isArray(value.images)) return [];
  const images: unknown[] = value.images;
  if (images.length > 24 || !images.every(image) || new Set(images.map(item => item.sha256)).size !== images.length) return [];
  return [...images].sort((a, b) => order[a.kind] - order[b.kind]);
}

const order: Record<ProductImageKind, number> = {angle: 0, "three-view": 1, detail: 2};
