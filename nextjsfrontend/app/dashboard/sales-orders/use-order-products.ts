"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { api, type SellableProduct } from "@/lib/api";
import { useApiResource } from "@/lib/use-api-resource";

/** Prices and branch stock of the products on an order, and only those. */
export function useOrderProducts({ storeId, branchId, productIds, revision }: {
  storeId: string | undefined;
  branchId: string | undefined;
  productIds: string[];
  revision?: string | number;
}) {
  const [known, setKnown] = useState<ReadonlyMap<string, SellableProduct>>(new Map());
  // A selection already contains stock and price from the scoped sellable endpoint.
  // Reuse it for just the next matching load, never across a stock revision.
  const picked = useRef<{ item: SellableProduct; storeId?: string; branchId?: string; revision?: string | number } | null>(null);
  const wanted = JSON.stringify([...new Set(productIds.filter(Boolean))].sort());
  const load = useCallback(
    async (accessToken: string) => {
      const ids = JSON.parse(wanted) as string[];
      const selection = picked.current;
      picked.current = null;
      if (!storeId || !ids.length) return null;
      if (selection && selection.storeId === storeId && selection.branchId === branchId &&
          selection.revision === revision && ids.length === 1 && selection.item.id === ids[0]) {
        return { branchId, ids, items: [selection.item] };
      }
      return { branchId, ids, items: await api.sellableProductsById(accessToken, { storeId, branchId, ids }) };
    },
    [branchId, storeId, wanted, revision],
  );
  const { data, error } = useApiResource(load, revision);
  const [merged, setMerged] = useState<typeof data>(null);
  if (data && data !== merged) {
    setMerged(data);
    const next = new Map(known);
    // One that is no longer sold must not stay on the order.
    for (const id of data.ids) next.delete(`${data.branchId}:${id}`);
    for (const item of data.items) next.set(`${data.branchId}:${item.id}`, item);
    setKnown(next);
  }

  const products = useMemo(() => {
    const prefix = `${branchId}:`;
    return new Map([...known].filter(([key]) => key.startsWith(prefix)).map(([, item]) => [item.id, item]));
  }, [branchId, known]);
  const remember = useCallback(
    (item: SellableProduct) => {
      picked.current = { item, storeId, branchId, revision };
      setKnown((current) => new Map(current).set(`${branchId}:${item.id}`, item));
    },
    [branchId, storeId, revision],
  );
  return { products, remember, error };
}
