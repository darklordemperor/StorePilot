"use client";

import { useCallback, useRef, useState, type FormEvent } from "react";
import { useOrderProducts } from "@/app/dashboard/sales-orders/use-order-products";
import { FormSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { PageAction, Section } from "@/components/dashboard-ui";
import { ProductPicker } from "@/components/product-picker";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ResourceState } from "@/components/resource-state";
import { api, type Branch, type PurchaseOrderDetail } from "@/lib/api";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import { purchaseFieldClass, purchaseSecondaryButton, usePurchasingResourceLabels } from "./purchasing-ui";

type PurchaseLine = { key: number; productId: string; quantity: string; unitCost: string };
const emptyLine = (key: number): PurchaseLine => ({ key, productId: "", quantity: "1", unitCost: "" });

export function PurchaseOrderEditor({
  onCreated,
  initialBranchId,
  initialProductId,
  initialQuantity,
}: {
  onCreated: (order: PurchaseOrderDetail) => void;
  initialBranchId?: string;
  initialProductId?: string;
  initialQuantity?: string;
}) {
  const { t } = usePreferences();
  const { defaultBranchId } = useStoreContext();
  const labels = usePurchasingResourceLabels();
  const branches = useApiResource(api.branches);
  const [branchId, setBranchId] = useState(initialBranchId ?? defaultBranchId ?? "");
  const activeBranches = branches.data?.filter((branch) => !branch.archivedAt) ?? [];
  const branch = activeBranches.find((item) => item.id === branchId);

  return (
    <Section title={t("createPurchaseOrder")}>
      <ResourceState
        skeleton={<FormSkeleton fields={1} />}
        {...labels}
        isLoading={branches.isLoading}
        error={branches.error}
        isEmpty={!activeBranches.length}
        emptyTitle={t("empty")}
        emptyDescription={t("emptyDescription")}
        onRetry={branches.reload}
      >
        <label className="mb-4 block max-w-sm text-sm font-semibold">
          {t("branch")}
          <select
            className={purchaseFieldClass}
            value={branchId}
            onChange={(event) => setBranchId(event.target.value)}
          >
            <option value="">{t("selectBranch")}</option>
            {activeBranches.map((item) => (
              <option key={item.id} value={item.id}>
                {item.store?.name ? `${item.store.name} · ${item.name}` : item.name}
              </option>
            ))}
          </select>
        </label>
        {branch ? (
          <PurchaseOrderForm
            key={branch.id}
            branch={branch}
            initialProductId={initialProductId}
            initialQuantity={initialQuantity}
            onCreated={onCreated}
          />
        ) : null}
      </ResourceState>
    </Section>
  );
}

function PurchaseOrderForm({
  branch,
  onCreated,
  initialProductId,
  initialQuantity,
}: {
  branch: Branch;
  onCreated: (order: PurchaseOrderDetail) => void;
  initialProductId?: string;
  initialQuantity?: string;
}) {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const labels = usePurchasingResourceLabels();
  const storeId = branch.storeId;
  const loadSuppliers = useCallback((token: string) => api.suppliers(token, { storeId }), [storeId]);
  const suppliers = useApiResource(loadSuppliers);
  const activeSuppliers = suppliers.data?.filter((supplier) => !supplier.archivedAt) ?? [];
  const [lines, setLines] = useState<PurchaseLine[]>(() => [
    initialProductId
      ? {
          key: 1,
          productId: initialProductId,
          quantity: initialQuantity && Number(initialQuantity) > 0 ? initialQuantity : "1",
          unitCost: "",
        }
      : emptyLine(1),
  ]);
  const chosenIds = lines.map((line) => line.productId);
  const { products, remember, error: productsError } = useOrderProducts({ storeId, branchId: branch.id, productIds: chosenIds });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const nextKey = useRef(2);

  function editLine(key: number, values: Partial<Omit<PurchaseLine, "key">>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...values } : line)));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth || pending) return;
    const form = new FormData(event.currentTarget);
    const items = lines.map(({ productId, quantity, unitCost }) => ({
      productId,
      quantity: Number(quantity),
      unitCost: Number(unitCost),
    }));
    if (
      lines.some(({ productId, quantity, unitCost }) => !products.has(productId) || !quantity || !unitCost) ||
      new Set(items.map((item) => item.productId)).size !== items.length
    ) {
      setError(new Error(t("purchaseValidation")));
      return;
    }
    setPending(true);
    setError(null);
    try {
      const order = await api.createPurchaseOrder(auth.accessToken, {
        branchId: branch.id,
        orderNumber: String(form.get("orderNumber") ?? "").trim(),
        supplierId: String(form.get("supplierId") ?? ""),
        items,
      });
      clearResourceCache("/purchase-orders");
      onCreated(order);
    } catch (failure) {
      setError(failure instanceof Error ? failure : new Error(t("requestFailed")));
    } finally {
      setPending(false);
    }
  }

  return (
    <ResourceState
      skeleton={<FormSkeleton fields={4} twoColumns />}
      {...labels}
      isLoading={suppliers.isLoading}
      error={suppliers.error}
      isEmpty={!activeSuppliers.length}
      emptyTitle={!suppliers.data?.length ? t("noSuppliers") : t("empty")}
      emptyDescription={!suppliers.data?.length ? t("noSuppliersDescription") : t("emptyDescription")}
      onRetry={suppliers.reload}
    >
      <form onSubmit={submit} className="space-y-4" aria-busy={pending}>
        <fieldset disabled={pending} className="min-w-0 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-semibold">
              {t("purchaseOrderNumber")}
              <input name="orderNumber" className={purchaseFieldClass} maxLength={80} required />
            </label>
            <label className="block text-sm font-semibold">
              {t("supplier")}
              <select name="supplierId" className={purchaseFieldClass} defaultValue="" required>
                <option value="">{t("selectSupplier")}</option>
                {activeSuppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="space-y-3">
            {lines.map((line) => (
              <div
                key={line.key}
                className="grid min-w-0 items-end gap-3 rounded-md border border-ui-border bg-surface-muted p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
              >
                <ProductPicker
                  storeId={storeId}
                  branchId={branch.id}
                  selected={products.get(line.productId) ?? null}
                  disabledIds={new Set(chosenIds)}
                  onPick={(product) => {
                    remember(product);
                    editLine(line.key, { productId: product.id });
                  }}
                  className={purchaseFieldClass}
                />
                <label className="min-w-0 text-sm font-semibold">
                  {t("quantity")}
                  <input
                    type="number"
                    min="1"
                    max="2147483647"
                    step="1"
                    value={line.quantity}
                    onChange={(event) => editLine(line.key, { quantity: event.target.value })}
                    className={purchaseFieldClass}
                    required
                  />
                </label>
                <label className="min-w-0 text-sm font-semibold">
                  {t("purchaseUnitCost")}
                  <input
                    type="number"
                    min="0"
                    max="9999999999.99"
                    step="0.01"
                    value={line.unitCost}
                    onChange={(event) => editLine(line.key, { unitCost: event.target.value })}
                    className={purchaseFieldClass}
                    required
                  />
                </label>
                {lines.length > 1 ? (
                  <button
                    type="button"
                    className={purchaseSecondaryButton}
                    onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}
                  >
                    {t("removePurchaseItem")}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
          <button
            type="button"
            className={purchaseSecondaryButton}
            disabled={lines.length >= 100}
            onClick={() => {
              const line = emptyLine(nextKey.current++);
              setLines((current) => [...current, line]);
            }}
          >
            {t("addProduct")}
          </button>
        </fieldset>
        <RequestErrorNotice error={error ?? productsError} />
        <PageAction type="submit" disabled={pending}>
          {t(pending ? "purchaseSaving" : "createPurchaseOrder")}
        </PageAction>
      </form>
    </ResourceState>
  );
}
