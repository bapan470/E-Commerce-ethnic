// A product's ORIGINAL colour lives only on the `products` row, never in
// `product_variants`. This decides whether it needs its own feed item.
// Shared by the product feed and the product-reviews feed so ids stay in sync.

export function hasSeparateBaseColor(
  product: { colors?: string[] | null; images?: string[] | null },
  variants: { color?: string | null; images?: string[] | null }[]
): boolean {
  if (variants.length === 0) return false;
  const color = product.colors?.[0]?.trim().toLowerCase();
  const image = product.images?.[0];
  if (!color || !image) return false;
  // Same colour name or same main photo = already in the feed as a variant.
  return !variants.some(
    (v) => v.color?.trim().toLowerCase() === color || v.images?.[0] === image
  );
}
