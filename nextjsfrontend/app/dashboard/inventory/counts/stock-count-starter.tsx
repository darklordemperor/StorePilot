"use client";

import { useCallback, useState, type FormEvent } from "react";
import { FormSkeleton, ListSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { PageAction, Section } from "@/components/dashboard-ui";
import { Pager } from "@/components/pager";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ResourceState } from "@/components/resource-state";
import { api, type StockCountDetail } from "@/lib/api";
import { useApiResource } from "@/lib/use-api-resource";
import { useDebounced } from "@/lib/use-debounced";
import { usePagedList } from "@/lib/use-paged-list";
import { countField, countSecondaryButton, useStockCountResourceLabels } from "./stock-count-ui";

export function StockCountStarter({
  onOpened,
  close,
}: {
  onOpened: (count: StockCountDetail) => void;
  close: () => void;
}) {
  const { t } = usePreferences();
  const { defaultBranchId } = useStoreContext();
  const labels = useStockCountResourceLabels();
  const { auth } = useAuth();
  const branches = useApiResource(api.branches);
  const activeBranches = branches.data?.filter((branch) => !branch.archivedAt) ?? [];
  const [branchId, setBranchId] = useState(defaultBranchId ?? "");
  const [selection, setSelection] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const storeId = activeBranches.find((branch) => branch.id === branchId)?.storeId;

  async function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth || pending || !branchId || !selection.length) return;
    setError(null);
    setPending(true);
    try {
      onOpened(await api.openStockCount(auth.accessToken, branchId, selection));
    } catch (failure) {
      setError(failure instanceof Error ? failure : new Error(t("requestFailed")));
    } finally {
      setPending(false);
    }
  }

  return (
    <Section
      title={t("stockCountNew")}
      aside={
        <button type="button" className={countSecondaryButton} onClick={close} disabled={pending}>
          {t("cancel")}
        </button>
      }
    >
      <ResourceState
        skeleton={<FormSkeleton fields={2} />}
        {...labels}
        isLoading={branches.isLoading}
        error={branches.error}
        isEmpty={!activeBranches.length}
        emptyTitle={t("empty")}
        emptyDescription={t("emptyDescription")}
        onRetry={branches.reload}
      >
        <form className="space-y-4" onSubmit={open} aria-busy={pending}>
          <fieldset disabled={pending} className="min-w-0 space-y-4">
            <label className="block max-w-md text-sm font-semibold">
              {t("branch")}
              <select
                className={countField}
                value={branchId}
                onChange={(event) => {
                  setBranchId(event.target.value);
                  setSelection([]);
                  setError(null);
                }}
                required
              >
                <option value="">{t("selectBranch")}</option>
                {activeBranches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.store?.name ? `${branch.store.name} · ${branch.name}` : branch.name}
                  </option>
                ))}
              </select>
            </label>
            {storeId ? (
              <StockCountProductPicker
                key={branchId}
                storeId={storeId}
                selection={selection}
                onToggle={(id, checked) =>
                  setSelection((current) =>
                    checked ? [...current, id] : current.filter((selected) => selected !== id),
                  )
                }
              />
            ) : null}
          </fieldset>
          <RequestErrorNotice error={error} />
          <PageAction type="submit" disabled={pending || !selection.length}>
            {t(pending ? "loading" : "stockCountNew")}
          </PageAction>
        </form>
      </ResourceState>
    </Section>
  );
}

function StockCountProductPicker({
  storeId,
  selection,
  onToggle,
}: {
  storeId: string;
  selection: string[];
  onToggle: (id: string, checked: boolean) => void;
}) {
  const { t } = usePreferences();
  const labels = useStockCountResourceLabels();
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const loadProducts = useCallback(
    (token: string, { limit, offset }: { limit: number; offset: number }) =>
      api.products(token, { storeId, search: term, view: "current", limit: limit + 1, offset }),
    [storeId, term],
  );
  const { items: products, error, isLoading, reload, ...pager } = usePagedList(loadProducts, { pageSize: 24 });

  return (
      <fieldset className="min-w-0 space-y-3 rounded-lg border border-ui-border bg-surface-muted p-3 sm:p-4">
        <legend className="px-1 text-sm font-bold">{t("stockCountProducts")}</legend>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="block w-full max-w-md text-sm font-semibold">
            {t("stockCountSearchProducts")}
            <input
              type="search"
              className={countField}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <p role="status" className="text-sm font-semibold tabular-nums text-foreground-secondary">
            {t("stockCountSelected")} {selection.length}/100
          </p>
        </div>
        <ResourceState
          skeleton={<ListSkeleton rows={6} />}
          {...labels}
          isLoading={isLoading}
          error={error}
          isEmpty={!products.length}
          emptyTitle={t(term ? "noMatchingProducts" : "empty")}
          emptyDescription={t(term ? "noMatchingProductsDescription" : "emptyDescription")}
          onRetry={reload}
        >
        <ul className="grid max-h-72 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2 xl:grid-cols-3">
          {products.map((product) => {
            const chosen = selection.includes(product.id);
            return (
              <li key={product.id} className="min-w-0">
                <label className="flex min-h-11 items-center gap-3 rounded-md border border-ui-border bg-surface px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-primary"
                    checked={chosen}
                    disabled={!chosen && selection.length >= 100}
                    onChange={(event) => onToggle(product.id, event.target.checked)}
                  />
                  <span className="min-w-0 wrap-anywhere">
                    <strong>{product.name}</strong>{" "}
                    <span className="text-xs text-foreground-secondary">{product.sku}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        </ResourceState>
        <Pager {...pager} label={t("stockCountProducts")} isLoading={isLoading} onChange={pager.setPage} />
      </fieldset>
  );
}
