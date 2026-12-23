type SoldLine = {
  id: string;
  quantity: number;
  refundedQuantity: number;
  lineTotal: string | number;
};

const toCents = (amount: string | number) => Math.round(Number(amount) * 100);

/** Mirrors the API: refunds share the order's discount and tax across its lines. */
export function estimateRefundCents(
  order: { totalAmount: string | number; refundedAmount: string | number; items: SoldLine[] },
  selected: { salesOrderItemId: string; quantity: number }[],
) {
  if (!selected.length) return 0;
  const gross = order.items.reduce((sum, line) => sum + toCents(line.lineTotal), 0);
  const total = toCents(order.totalAmount);
  const unrefunded = Math.max(0, total - toCents(order.refundedAmount));
  const quantities = new Map(selected.map((item) => [item.salesOrderItemId, item.quantity]));
  const closesOrder = order.items.every(
    (line) => (quantities.get(line.id) ?? 0) === line.quantity - line.refundedQuantity,
  );
  if (closesOrder) return unrefunded;
  if (gross <= 0) return 0;
  const planned = order.items.reduce((sum, line) => {
    const paid = (quantity: number) =>
      Math.round((toCents(line.lineTotal) * quantity * total) / (gross * line.quantity));
    return sum + paid(line.refundedQuantity + (quantities.get(line.id) ?? 0)) - paid(line.refundedQuantity);
  }, 0);
  return Math.min(planned, unrefunded);
}
