import type { UpdateProductInput } from "@/lib/api";
export type PickedProduct = { id: string; name: string };
export const emptyForm = {
  name: "",
  sku: "",
  barcode: "",
  imageUrl: "",
  preferredSupplierId: "",
  categoryId: "",
  price: "",
  cost: "",
  parentProduct: null as PickedProduct | null,
  variantSize: "",
  variantColor: "",
  isBundle: false,
  bundleComponents: [{ product: null as PickedProduct | null, quantity: "1" }],
};
export type ProductForm = typeof emptyForm;

export function productChanges(
  form: ProductForm,
  original: ProductForm,
  priceChangeReason: string,
): UpdateProductInput {
  return {
    name: form.name === original.name ? undefined : form.name,
    sku: form.sku === original.sku ? undefined : form.sku,
    barcode: form.barcode === original.barcode ? undefined : form.barcode || undefined,
    imageUrl: form.imageUrl === original.imageUrl ? undefined : form.imageUrl.trim() || undefined,
    preferredSupplierId:
      form.preferredSupplierId === original.preferredSupplierId
        ? undefined
        : form.preferredSupplierId || undefined,
    categoryId: form.categoryId === original.categoryId ? undefined : form.categoryId || undefined,
    price: Number(form.price) === Number(original.price) ? undefined : Number(form.price),
    cost: Number(form.cost) === Number(original.cost) ? undefined : Number(form.cost),
    priceChangeReason:
      (Number(form.price) !== Number(original.price) || Number(form.cost) !== Number(original.cost)) &&
      priceChangeReason.trim()
        ? priceChangeReason.trim()
        : undefined,
    variantAttributes:
      form.variantSize === original.variantSize && form.variantColor === original.variantColor
        ? undefined
        : {
            ...(form.variantSize.trim() ? { size: form.variantSize.trim() } : {}),
            ...(form.variantColor.trim() ? { color: form.variantColor.trim() } : {}),
          },
  };
}
