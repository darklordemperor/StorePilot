import type { Product, SalesOrderDetail } from "@/lib/api";

export const maxOrderQuantity = 2_147_483_647;

export type OrderLine = {
  key: string;
  productId: string;
  quantity: string;
  savedItem?: SalesOrderDetail["items"][number];
};

export const emptyOrderLine: OrderLine = { key: "new-0", productId: "", quantity: "1" };

export function priceOrderLines(lines: OrderLine[], products: Product[], stock?: ReadonlyMap<string, number>, requireStock = false) {
  const productsById = new Map(products.map((product) => [product.id, product]));
  return lines.map((line) => {
    const quantity = Number(line.quantity);
    const unitPrice = line.savedItem?.unitPrice ?? productsById.get(line.productId)?.price;
    const valid = unitPrice !== undefined && Number.isInteger(quantity) && quantity >= 1 && quantity <= maxOrderQuantity;
    const available = stock && unitPrice !== undefined ? stock.get(line.productId) ?? 0 : undefined;
    return {
      line, quantity, unitPrice, valid, available,
      insufficient: requireStock && valid && available !== undefined && quantity > available,
      cents: valid ? Math.round(Number(unitPrice) * quantity * 100) : 0,
    };
  });
}
