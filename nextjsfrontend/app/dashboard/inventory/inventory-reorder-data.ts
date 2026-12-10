import type { InventoryReorderRule, InventoryStock } from "@/lib/api";

export const defaultReorderLevels = { minimum: 10, target: 11 };
export const maxStockLevel = 2_147_483_647;

export function stockPair(productId: string, branchId: string) {
  return `${productId}:${branchId}`;
}

export function inventoryReorderRows(stock: InventoryStock[], rules: InventoryReorderRule[]) {
  const balances = new Map(stock.map((item) => [stockPair(item.productId, item.branchId), item]));
  const levels = new Map(rules.map((rule) => [stockPair(rule.productId, rule.branchId), rule]));
  const pairs = new Set([...balances.keys(), ...levels.keys()]);

  return [...pairs].map((key) => {
    const balance = balances.get(key);
    const rule = levels.get(key);
    const quantity = balance?.quantity ?? 0;
    const { minimum, target } = rule ?? defaultReorderLevels;
    const product = balance?.product ?? rule?.product;
    const branch = balance?.branch ?? rule?.branch;
    const archived = Boolean(product?.archivedAt || branch?.archivedAt);
    const active = product?.isActive !== false && !archived;
    const isLow = active && quantity <= minimum;

    return {
      productId: balance?.productId ?? rule?.productId ?? "",
      branchId: balance?.branchId ?? rule?.branchId ?? "",
      balance,
      product: product?.name ?? (balance?.productId ?? rule?.productId ?? ""),
      branch: branch?.name ?? (balance?.branchId ?? rule?.branchId ?? ""),
      quantity, minimum, target, active, archived, isLow,
      needed: isLow ? target - quantity : 0,
    };
  });
}
