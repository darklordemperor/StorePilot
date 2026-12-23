"use client";

import { Plus, Shuffle } from "lucide-react";
import { FormEvent, useCallback, useRef, useState } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { Badge, DataTable, EmptyState, PageAction, Section } from "@/components/dashboard-ui";
import { TableSkeleton } from "@/components/skeleton";
import { ResourceState } from "@/components/resource-state";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { Pager } from "@/components/pager";
import { SearchPicker } from "@/components/search-picker";
import { useStoreContext } from "@/components/store-context-provider";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError } from "@/lib/api";
import type { Product, StockMovement } from "@/lib/api";
import { formatDateTime, movementQuantity } from "@/lib/dashboard-data";
import { canManage } from "@/lib/roles";
import { focusFormField } from "@/lib/focus-form-field";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import { usePagedList } from "@/lib/use-paged-list";

type ManualMovementType = Exclude<StockMovement["type"], "SALE">;

const initialForm = { type: "IN" as ManualMovementType, branchId: "", quantity: "", note: "" };

export default function StockMovementsPage() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const canEdit = canManage(auth?.user.role);

  const { activeStoreId } = useStoreContext();
  const storeId = activeStoreId || undefined;
  const loadMovements = useCallback(
    (token: string, { limit, offset }: { limit: number; offset: number }) =>
      api.stockMovements(token, { storeId, limit: limit + 1, offset }),
    [storeId],
  );
  const loadProducts = useCallback(
    async (token: string, { search, limit }: { search: string; limit: number }) => {
      const items = await api.products(token, { storeId, search, view: "current", limit });
      return { items, hasMore: items.length === limit };
    },
    [storeId],
  );
  const { items: movements, error, isLoading, reload, ...pager } = usePagedList(loadMovements);
  const branches = useApiResource(api.branches);
  const [form, setForm] = useState(initialForm);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const availableBranches = branches.data?.filter((branch) => !branch.archivedAt && branch.storeId === selectedProduct?.storeId) ?? [];
  const selectedBranch = availableBranches.find((branch) => branch.id === form.branchId);
  const [actionError, setActionError] = useState<ApiError | string>("");
  const [isSaving, setIsSaving] = useState(false);
  const firstField = useRef<HTMLInputElement>(null);

  async function createMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || !selectedProduct || !selectedBranch || isSaving) return;
    setActionError("");
    setIsSaving(true);
    try {
      await api.createStockMovement(auth.accessToken, {
        type: form.type,
        quantity: Number(form.quantity),
        productId: selectedProduct.id,
        branchId: selectedBranch.id,
        note: form.note || undefined,
      });
      setForm(initialForm);
      setSelectedProduct(null);
      pager.setPage(0);
      clearResourceCache();
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <DashboardShell
      title={t("stockMovements")}
      description={t("stockMovementsDescription")}
      action={canEdit ? <PageAction onClick={() => focusFormField(firstField.current)} disabled={isSaving}><Plus size={16} /> {t("newMovement")}</PageAction> : null}
    >
      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <Section title={t("movementLedger")} aside={<Shuffle size={16} className="text-foreground-muted" />}>
          <ResourceState
            skeleton={<TableSkeleton columns={6} />}
            isLoading={isLoading}
            error={error}
            isEmpty={!movements.length}
            emptyTitle={t("empty")}
            emptyDescription={t("emptyDescription")}
            forbiddenTitle={t("forbidden")}
            forbiddenDescription={t("forbiddenDescription")}
            errorTitle={t("requestFailed")}
            retryLabel={t("retry")}
            onRetry={reload}
          >
            <DataTable
              columns={[t("type"), t("product"), t("branch"), t("quantity"), t("user"), t("time")]}
              rows={movements.map((movement) => {
                const qty = movementQuantity(movement);
                return [
                  <div key="type">
                    <Badge tone={movement.type === "IN" || movement.type === "RETURN" ? "emerald" : movement.type === "ADJUSTMENT" ? "amber" : "rose"}>{movement.type}</Badge>
                    {movement.stockTransferId ? <p title={movement.stockTransferId} className="mt-1 text-xs text-foreground-secondary">{t("transferReference")} {movement.stockTransferId.slice(0, 8)}</p> : null}
                    {movement.purchaseReceiptId ? <p title={movement.purchaseReceiptId} className="mt-1 text-xs text-foreground-secondary">{t("purchaseReceiptReference")} {movement.purchaseReceiptId.slice(0, 8)}</p> : null}
                    {movement.stockCountId ? <p title={movement.stockCountId} className="mt-1 text-xs text-foreground-secondary">{t("stockCountReference")} {movement.stockCountId.slice(0, 8)}</p> : null}
                    {movement.salesRefundId ? <p title={movement.salesRefundId} className="mt-1 text-xs text-foreground-secondary">{t("refundReference")} {movement.salesRefundId.slice(0, 8)}</p> : null}
                  </div>,
                  movement.product?.name ?? movement.productId,
                  movement.branch?.name ?? movement.branchId,
                  <span key="qty" className={movement.type === "ADJUSTMENT" ? "font-semibold" : qty.startsWith("+") ? "font-semibold text-success" : "font-semibold text-danger"}>{qty}</span>,
                  movement.user?.name || movement.user?.email || "-",
                  formatDateTime(movement.createdAt),
                ];
              })}
            />
          </ResourceState>
          <Pager {...pager} label={t("stockMovements")} isLoading={isLoading} onChange={pager.setPage} />
        </Section>

        {canEdit ? (
          <Section title={t("recordMovement")}>
            <form onSubmit={createMovement} className="space-y-4">
              <SearchPicker
                label={t("product")}
                selected={selectedProduct}
                placeholder={t("selectProduct")}
                required
                inputRef={firstField}
                describe={(product) => product.sku}
                load={loadProducts}
                onPick={(product) => {
                  setSelectedProduct(product);
                  setForm((current) => ({ ...current, branchId: "" }));
                }}
                className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field"
              />
              <label className="block text-sm font-semibold text-foreground-secondary">
                {t("branch")}
                <select required disabled={isSaving || !availableBranches.length} value={selectedBranch?.id ?? ""} onChange={(event) => setForm((current) => ({ ...current, branchId: event.target.value }))} className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field px-3 text-sm text-foreground">
                  <option value="">{t("selectBranch")}</option>
                  {availableBranches.map((branch) => <option key={branch.id} value={branch.id}>{branch.code ? `${branch.name} (${branch.code})` : branch.name}</option>)}
                </select>
              </label>
              <label className="block text-sm font-semibold text-foreground-secondary">
                {t("type")}
                <select value={form.type} onChange={(event) => setForm((current) => ({ ...current, type: event.target.value as ManualMovementType }))} className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field px-3 text-sm text-foreground">
                  <option value="IN">IN</option>
                  <option value="OUT">OUT</option>
                  <option value="ADJUSTMENT">ADJUSTMENT</option>
                  <option value="RETURN">RETURN</option>
                </select>
              </label>
              <label className="block text-sm font-semibold text-foreground-secondary">
                {t("quantity")}
                <input required type="number" min={form.type === "ADJUSTMENT" ? 0 : 1} value={form.quantity} onChange={(event) => setForm((current) => ({ ...current, quantity: event.target.value }))} placeholder="10" className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground" />
              </label>
              <label className="block text-sm font-semibold text-foreground-secondary">
                {t("note")}
                <input value={form.note} onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))} className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground" />
              </label>
              <RequestErrorNotice error={actionError || branches.error} />
              <button type="submit" disabled={isSaving || !selectedProduct || !selectedBranch} className="ui-primary-depth h-10 w-full rounded-md bg-primary text-sm font-bold text-primary-foreground transition enabled:hover:bg-primary-hover disabled:opacity-60">{isSaving ? t("loading") : t("recordMovement")}</button>
            </form>
          </Section>
        ) : (
          <Section title={t("recordMovement")}>
            <EmptyState title={t("readOnly")} description={t("forbiddenDescription")} />
          </Section>
        )}
      </div>
    </DashboardShell>
  );
}
