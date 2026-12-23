"use client";

import { type Ref, useCallback } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { SearchPicker } from "@/components/search-picker";
import { api, type SellableProduct } from "@/lib/api";

/** Searches the active products of a store, with their stock at one branch. */
export function ProductPicker({ storeId, branchId, selected, onPick, className, disabledIds, inputRef }: {
  storeId: string | undefined;
  branchId: string | undefined;
  selected: { id: string; name: string } | null;
  onPick: (product: SellableProduct) => void;
  className: string;
  disabledIds?: ReadonlySet<string>;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const { t } = usePreferences();
  const load = useCallback(
    async (accessToken: string, query: { search: string; limit: number }) =>
      storeId ? api.sellableProducts(accessToken, { storeId, branchId, ...query }) : { items: [], hasMore: false },
    [branchId, storeId],
  );
  return (
    <SearchPicker
      label={t("product")}
      selected={selected}
      placeholder={t("selectProduct")}
      required
      inputRef={inputRef}
      disabledIds={disabledIds}
      describe={(item) => item.sku}
      load={load}
      onPick={(item) => { if (item) onPick(item); }}
      className={className}
    />
  );
}
