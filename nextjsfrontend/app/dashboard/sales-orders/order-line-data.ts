import type { SalesOrderDetail, SellableProduct } from "@/lib/api";

export const maxOrderQuantity = 2_147_483_647;

export type OrderLine = {
  key: string;
  productId: string;
  quantity: string;
  savedItem?: SalesOrderDetail["items"][number];
};

export const emptyOrderLine: OrderLine = { key: "new-0", productId: "", quantity: "1" };

export function priceOrderLines(lines: OrderLine[], products: ReadonlyMap<string, SellableProduct>, requireStock = false) {
  return lines.map((line) => {
    const quantity = Number(line.quantity);
    const product = products.get(line.productId);
    const unitPrice = line.savedItem?.unitPrice ?? product?.price;
    const valid = unitPrice !== undefined && Number.isInteger(quantity) && quantity >= 1 && quantity <= maxOrderQuantity;
    const available = line.savedItem ? undefined : product?.quantity ?? undefined;
    return {
      line, product, quantity, unitPrice, valid, available,
      insufficient: requireStock && valid && available !== undefined && quantity > available,
      cents: valid ? Math.round((Math.round(Number(unitPrice) * 10_000) * quantity) / 100) : 0,
    };
  });
}

/** Sum the already-rounded minor units used by both editors. */
export function orderSubtotal(lines: readonly { cents: number }[]) {
  return lines.reduce((sum, line) => sum + line.cents, 0) / 100;
}
