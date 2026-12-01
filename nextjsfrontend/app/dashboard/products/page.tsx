"use client";

import { Archive, Pencil, Plus } from "lucide-react";
import { FormEvent, useCallback, useRef, useState } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { Badge, DataTable, EmptyState, Field, PageAction, Section } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError } from "@/lib/api";
import type { InventoryStock, Product, Store, UpdateProductInput } from "@/lib/api";
import { formatCurrency, productStock } from "@/lib/dashboard-data";
import { focusFormField } from "@/lib/focus-form-field";
import { canDeleteOwnerOnly, canManage } from "@/lib/roles";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";

type ProductsPayload = {
  products: Product[];
  inventory: InventoryStock[];
  stores: Store[];
};

const emptyForm = { name: "", sku: "", price: "", cost: "" };
type ProductForm = typeof emptyForm;

export default function ProductsPage() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const loadProducts = useCallback(async (token: string): Promise<ProductsPayload> => {
    const [products, inventory, stores] = await Promise.all([
      api.products(token),
      api.inventory(token),
      api.stores(token),
    ]);
    return { products, inventory, stores };
  }, []);
  const { data, error, isLoading, reload } = useApiResource(loadProducts, "dashboard:products");
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const matchingProducts = data?.products.filter(({ name, sku, description }) =>
    !query || [name, sku, description].some((value) => value?.toLowerCase().includes(query)),
  ) ?? [];
  const products = matchingProducts.filter((product) => !product.archivedAt);
  const archivedProducts = matchingProducts.filter((product) => product.archivedAt);
  const inventory = data?.inventory ?? [];
  const stores = data?.stores ?? [];
  const canEdit = canManage(auth?.user.role);
  const canArchive = canDeleteOwnerOnly(auth?.user.role);
  const [createForm, setCreateForm] = useState(emptyForm);
  const [editing, setEditing] = useState<{ productId: string; original: ProductForm; form: ProductForm } | null>(null);
  const [actionError, setActionError] = useState<ApiError | string>("");
  const [isSaving, setIsSaving] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [success, setSuccess] = useState<"productAdded" | "productUpdated" | null>(null);
  const productName = useRef<HTMLInputElement>(null);
  const form = editing?.form ?? createForm;
  const storeId = stores[0]?.id;
  const isBusy = isSaving || isArchiving;
  const changes: UpdateProductInput | null = editing ? {
    name: form.name === editing.original.name ? undefined : form.name,
    sku: form.sku === editing.original.sku ? undefined : form.sku,
    price: Number(form.price) === Number(editing.original.price) ? undefined : Number(form.price),
    cost: Number(form.cost) === Number(editing.original.cost) ? undefined : Number(form.cost),
  } : null;
  const hasChanges = changes !== null && Object.values(changes).some((value) => value !== undefined);

  function changeField(field: keyof ProductForm, value: string) {
    if (editing) {
      setEditing((current) => current && { ...current, form: { ...current.form, [field]: value } });
    } else {
      setCreateForm((current) => ({ ...current, [field]: value }));
    }
  }

  function startEditing(product: Product) {
    if (isBusy || (editing && editing.productId !== product.id)) return;
    if (!editing) {
      const values = {
        name: product.name,
        sku: product.sku,
        price: Number(product.price).toFixed(2),
        cost: Number(product.cost).toFixed(2),
      };
      setSuccess(null);
      setActionError("");
      setEditing({ productId: product.id, original: values, form: values });
    }
    focusFormField(productName.current);
  }

  function cancelEditing() {
    setEditing(null);
    setActionError("");
    focusFormField(productName.current);
  }

  async function saveProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy || (editing && !hasChanges)) return;
    setSuccess(null);
    if (!auth?.accessToken || (!editing && !storeId)) {
      setActionError(t("requestFailed"));
      return;
    }

    setActionError("");
    setIsSaving(true);

    try {
      if (editing && changes) {
        await api.updateProduct(auth.accessToken, editing.productId, changes);
        setEditing(null);
        setSuccess("productUpdated");
      } else if (storeId) {
        await api.createProduct(auth.accessToken, {
          name: form.name,
          sku: form.sku,
          price: Number(form.price),
          cost: form.cost ? Number(form.cost) : undefined,
          storeId,
          isActive: true,
        });
        setCreateForm(emptyForm);
        setSuccess("productAdded");
      }
      clearResourceCache();
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setIsSaving(false);
    }
  }

  async function archiveProduct(id: string) {
    if (!auth?.accessToken || isBusy || editing) return;
    setSuccess(null);
    setActionError("");
    setIsArchiving(true);
    try {
      await api.archiveProduct(auth.accessToken, id);
      clearResourceCache();
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setIsArchiving(false);
    }
  }

  return (
    <DashboardShell
      title={t("products")}
      description={t("productDescription")}
      action={canEdit ? <PageAction disabled={isBusy || editing !== null} onClick={() => focusFormField(productName.current)}><Plus size={16} /> {t("addProduct")}</PageAction> : null}
    >
      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <Section title={t("productCatalog")}>
          <div className="mb-4 max-w-sm">
            <Field type="search" label={t("searchProducts")} placeholder={t("searchProductsPlaceholder")} value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          <ResourceState
            isLoading={isLoading}
            error={error}
            isEmpty={!products.length}
            emptyTitle={t(query ? "noMatchingProducts" : "empty")}
            emptyDescription={t(query ? "noMatchingProductsDescription" : "emptyDescription")}
            forbiddenTitle={t("forbidden")}
            forbiddenDescription={t("forbiddenDescription")}
            errorTitle={t("requestFailed")}
            retryLabel={t("retry")}
            onRetry={reload}
          >
            <DataTable
              columns={[t("name"), t("sku"), t("price"), t("stock"), t("status"), ...(canEdit ? [t("actions")] : [])]}
              rows={products.map((product) => [
                <span key="name" className="font-semibold text-foreground">{product.name}</span>,
                product.sku ?? "-",
                formatCurrency(product.price),
                productStock(product, inventory),
                <Badge key="status" tone={product.isActive ? "emerald" : "slate"}>{product.isActive ? t("active") : t("inactive")}</Badge>,
                ...(canEdit ? [
                  <div key="actions" className="flex flex-wrap gap-1">
                    <button type="button" aria-label={`${t("editProduct")} ${product.name}`} disabled={isBusy || (editing !== null && editing.productId !== product.id)} onClick={() => startEditing(product)} className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 font-semibold whitespace-nowrap text-primary enabled:hover:bg-selected/40 disabled:opacity-50">
                      <Pencil size={14} /> {t("edit")}
                    </button>
                    {canArchive ? (
                      <button type="button" disabled={isBusy || editing !== null} onClick={() => archiveProduct(product.id)} className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 font-semibold whitespace-nowrap text-foreground-secondary enabled:hover:bg-surface-muted disabled:opacity-50">
                        <Archive size={14} /> {t("archive")}
                      </button>
                    ) : null}
                  </div>,
                ] : []),
              ])}
            />
          </ResourceState>
        </Section>

        {canEdit ? (
          <Section title={t(editing ? "editProduct" : "productDetails")}>
            <form onSubmit={saveProduct} className="space-y-4">
              <fieldset disabled={isBusy} className="min-w-0 space-y-4">
                <label className="block text-sm font-semibold text-foreground-secondary">
                  {t("name")}
                  <input ref={productName} required value={form.name} onChange={(event) => changeField("name", event.target.value)} placeholder="Specialty Dark Roast" className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground" />
                </label>
                <label className="block text-sm font-semibold text-foreground-secondary">
                  {t("sku")}
                  <input value={form.sku} onChange={(event) => changeField("sku", event.target.value)} placeholder="COF-DR-01" className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground" />
                </label>
                <label className="block text-sm font-semibold text-foreground-secondary">
                  {t("price")}
                  <input required type="number" step="0.01" min="0" value={form.price} onChange={(event) => changeField("price", event.target.value)} placeholder="14.50" className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground" />
                </label>
                <label className="block text-sm font-semibold text-foreground-secondary">
                  {t("cost")}
                  <input required={editing !== null} type="number" step="0.01" min="0" value={form.cost} onChange={(event) => changeField("cost", event.target.value)} placeholder="8.00" className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground" />
                </label>
              </fieldset>
              <RequestErrorNotice error={actionError} />
              {success ? <p role="status" className="rounded-md bg-success-surface px-3 py-2 text-sm font-medium text-success">{t(success)}</p> : null}
              <div className="flex gap-2">
                <button disabled={isBusy || (editing ? !hasChanges : !storeId)} className="ui-primary-depth h-10 flex-1 rounded-md bg-primary px-3 text-sm font-bold text-primary-foreground transition enabled:hover:bg-primary-hover disabled:opacity-60">{t(isSaving ? "loading" : editing ? "saveChanges" : "saveProduct")}</button>
                {editing ? (
                  <button type="button" disabled={isBusy} onClick={cancelEditing} className="h-10 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-foreground-secondary shadow-ui-control enabled:hover:bg-surface-muted disabled:opacity-60">
                    {t("cancel")}
                  </button>
                ) : null}
              </div>
            </form>
          </Section>
        ) : (
          <Section title={t("productDetails")}>
            <EmptyState title={t("readOnly")} description={t("forbiddenDescription")} />
          </Section>
        )}
      </div>

      {data && (!query || archivedProducts.length) ? <div className="mt-6">
        <Section title={t("archivedProducts")}>
          {archivedProducts.length ? (
            <DataTable
              columns={[t("name"), t("sku"), t("stock")]}
              rows={archivedProducts.map((product) => [product.name, product.sku, productStock(product, inventory)])}
            />
          ) : <EmptyState title={t("noArchivedProducts")} description={t("noArchivedProductsDescription")} />}
        </Section>
      </div> : null}
    </DashboardShell>
  );
}
