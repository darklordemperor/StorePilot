import type { Prisma } from '../generated/prisma/client';

export async function expandBundleStockItems(
  tx: Prisma.TransactionClient,
  items: Array<{ productId: string; quantity: number }>,
): Promise<Array<{ productId: string; quantity: number }>> {
  if (!items.length || !tx.productBundleItem?.findMany) {
    return items;
  }
  const productIds = Array.from(new Set(items.map((i) => i.productId)));
  const bundleLinks = await tx.productBundleItem.findMany({
    where: { bundleProductId: { in: productIds } },
    select: {
      bundleProductId: true,
      componentProductId: true,
      quantity: true,
    },
  });
  if (!bundleLinks.length) {
    return items;
  }
  const byBundle = new Map<
    string,
    Array<{ componentProductId: string; quantity: number }>
  >();
  for (const link of bundleLinks) {
    const list = byBundle.get(link.bundleProductId) ?? [];
    list.push({
      componentProductId: link.componentProductId,
      quantity: link.quantity,
    });
    byBundle.set(link.bundleProductId, list);
  }

  const expanded: Array<{ productId: string; quantity: number }> = [];
  for (const item of items) {
    const components = byBundle.get(item.productId);
    if (!components?.length) {
      expanded.push(item);
    } else {
      for (const comp of components) {
        expanded.push({
          productId: comp.componentProductId,
          quantity: item.quantity * comp.quantity,
        });
      }
    }
  }
  return expanded;
}
