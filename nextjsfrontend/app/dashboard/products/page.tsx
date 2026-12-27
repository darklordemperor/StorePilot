"use client";

import { Archive, ArchiveRestore, Download, ImageIcon, Pencil, Plus, Printer } from "lucide-react";
import { FormEvent, useCallback, useMemo, useRef, useState } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { Badge, DataTable, EmptyState, Field, PageAction, Section } from "@/components/dashboard-ui";
import { TableSkeleton } from "@/components/skeleton";
import { ResourceState } from "@/components/resource-state";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { Pager } from "@/components/pager";
import { SearchPicker } from "@/components/search-picker";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError, resolveProductImageUrl } from "@/lib/api";
import type { Branch, Category, Product, Store, Supplier, UpdateProductInput } from "@/lib/api";
import { useStoreContext } from "@/components/store-context-provider";
import { ProductCsvImport } from "./product-csv-import";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency } from "@/lib/dashboard-data";
import { focusFormField } from "@/lib/focus-form-field";
import { canDeleteOwnerOnly, canManage } from "@/lib/roles";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import { ProductSearchField } from "@/components/product-search-field";
import { usePagedList } from "@/lib/use-paged-list";

type ProductLookups = {
  stores: Store[];
  branches: Branch[];
  suppliers: Supplier[];
  categories: Category[];
};
type ListPage = { limit: number; offset: number };
type PickedProduct = { id: string; name: string };

const pickerClass = "mt-2 h-10 w-full rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field";
const maxImageBytes = 2 * 1024 * 1024;
const allowedImageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

const emptyForm = {
  name: "",
  sku: "",
  barcode: "",
  imageUrl: "",
  preferredSupplierId: "",
  categoryId: "",
  price: "",
  cost: "",
  parentProduct: null as PickedProduct | null,
  variantSize: "",
  variantColor: "",
  isBundle: false,
  bundleComponents: [{ product: null as PickedProduct | null, quantity: "1" }],
};
type ProductForm = typeof emptyForm;

export default function ProductsPage() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const { activeStoreId, defaultBranchId } = useStoreContext();
  const loadLookups = useCallback(
    async (token: string): Promise<ProductLookups> => {
      const [stores, branches, suppliers, categories] = await Promise.all([
        api.stores(token),
        api.branches(token),
        api.suppliers(token, activeStoreId ? { storeId: activeStoreId } : undefined),
        api.categories(token),
      ]);
      return { stores, branches, suppliers, categories };
    },
    [activeStoreId],
  );
  const lookups = useApiResource(loadLookups);
  const [query, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const filter = useMemo(
    () => ({ storeId: activeStoreId || undefined, search: query, categoryId: categoryFilter || undefined }),
    [activeStoreId, categoryFilter, query],
  );
  const loadCurrent = useCallback(
    (token: string, { limit, offset }: ListPage) => api.products(token, { ...filter, view: "current", limit: limit + 1, offset }),
    [filter],
  );
  const loadArchived = useCallback(
    (token: string, { limit, offset }: ListPage) => api.products(token, { ...filter, view: "archived", limit: limit + 1, offset }),
    [filter],
  );
  const current = usePagedList(loadCurrent);
  const archived = usePagedList(loadArchived, { pageSize: 10 });
  const products = current.items;
  const loadPicks = useCallback(
    async (token: string, usableAs: "parent" | "component", { search, limit }: { search: string; limit: number }) => {
      const items = await api.products(token, { storeId: activeStoreId || undefined, search, limit, usableAs, view: "current" });
      return { items, hasMore: items.length === limit };
    },
    [activeStoreId],
  );
  const loadParents = useCallback((token: string, page: { search: string; limit: number }) => loadPicks(token, "parent", page), [loadPicks]);
  const loadComponents = useCallback((token: string, page: { search: string; limit: number }) => loadPicks(token, "component", page), [loadPicks]);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [renamedCategoryId, setRenamedCategoryId] = useState<string | null>(null);
  const categories = (lookups.data?.categories ?? []).filter((cat) => !activeStoreId || !cat.storeId || cat.storeId === activeStoreId);
  const stores = lookups.data?.stores ?? [];
  const branches = lookups.data?.branches ?? [];
  const suppliers = (lookups.data?.suppliers ?? []).filter((supplier) => !supplier.archivedAt);
  const canEdit = canManage(auth?.user.role);
  const canArchive = canDeleteOwnerOnly(auth?.user.role);
  const [createForm, setCreateForm] = useState(emptyForm);
  const [editing, setEditing] = useState<{ productId: string; original: ProductForm; form: ProductForm } | null>(null);
  const [actionError, setActionError] = useState<ApiError | string>("");
  const [isSaving, setIsSaving] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [labels, setLabels] = useState<Product[] | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [success, setSuccess] = useState<"productAdded" | "productUpdated" | null>(null);
  const [imageFile, setImageFile] = useState<{ name: string; dataUrl: string } | null>(null);
  const [imageFileError, setImageFileError] = useState("");
  const [priceChangeReason, setPriceChangeReason] = useState("");
  const imageInput = useRef<HTMLInputElement>(null);
  const productName = useRef<HTMLInputElement>(null);
  const categoryName = useRef<HTMLInputElement>(null);
  const form = editing?.form ?? createForm;
  const storeId = activeStoreId || stores[0]?.id;
  const isBusy = isSaving || isArchiving;
  const changes: UpdateProductInput | null = editing ? {
    name: form.name === editing.original.name ? undefined : form.name,
    sku: form.sku === editing.original.sku ? undefined : form.sku,
    barcode: form.barcode === editing.original.barcode ? undefined : form.barcode || undefined,
    imageUrl: form.imageUrl === editing.original.imageUrl ? undefined : form.imageUrl.trim() || undefined,
    preferredSupplierId:
      form.preferredSupplierId === editing.original.preferredSupplierId ? undefined : form.preferredSupplierId || undefined,
    categoryId:
      form.categoryId === editing.original.categoryId ? undefined : form.categoryId || undefined,
    price: Number(form.price) === Number(editing.original.price) ? undefined : Number(form.price),
    cost: Number(form.cost) === Number(editing.original.cost) ? undefined : Number(form.cost),
    priceChangeReason:
      (Number(form.price) !== Number(editing.original.price) || Number(form.cost) !== Number(editing.original.cost)) &&
      priceChangeReason.trim()
        ? priceChangeReason.trim()
        : undefined,
    variantAttributes:
      form.variantSize === editing.original.variantSize && form.variantColor === editing.original.variantColor
        ? undefined
        : {
            ...(form.variantSize.trim() ? { size: form.variantSize.trim() } : {}),
            ...(form.variantColor.trim() ? { color: form.variantColor.trim() } : {}),
          },
  } : null;
  const hasFieldChanges = changes !== null && Object.values(changes).some((value) => value !== undefined);
  const hasChanges = hasFieldChanges || imageFile !== null;

  function clearImageFile() {
    setImageFile(null);
    setImageFileError("");
    if (imageInput.current) imageInput.current.value = "";
  }

  function pickImageFile(file: File | undefined) {
    setImageFileError("");
    if (!file) return setImageFile(null);
    if (!allowedImageTypes.has(file.type)) return setImageFileError(t("productImageInvalidType"));
    if (file.size > maxImageBytes) return setImageFileError(t("productImageTooLarge"));
    const reader = new FileReader();
    reader.onload = () => setImageFile({ name: file.name, dataUrl: String(reader.result) });
    reader.onerror = () => setImageFileError(t("requestFailed"));
    reader.readAsDataURL(file);
  }

  function changeField<K extends keyof ProductForm>(field: K, value: ProductForm[K]) {
    if (editing) {
      setEditing((current) => current && { ...current, form: { ...current.form, [field]: value } });
    } else {
      setCreateForm((current) => ({ ...current, [field]: value }));
    }
  }

  function startEditing(product: Product) {
    if (isBusy || (editing && editing.productId !== product.id)) return;
    if (!editing) {
      const attrs = product.variantAttributes ?? {};
      const values: ProductForm = {
        name: product.name,
        sku: product.sku,
        barcode: product.barcode ?? "",
        imageUrl: product.imageUrl ?? "",
        preferredSupplierId: product.preferredSupplierId ?? "",
        categoryId: product.categoryId ?? "",
        price: Number(product.price).toFixed(2),
        cost: Number(product.cost).toFixed(2),
        parentProduct: null,
        variantSize: attrs.size ?? "",
        variantColor: attrs.color ?? "",
        isBundle: Boolean(product.isBundle),
        bundleComponents: emptyForm.bundleComponents,
      };
      setSuccess(null);
      setActionError("");
      setEditing({ productId: product.id, original: values, form: values });
      setPriceChangeReason("");
      clearImageFile();
    }
    focusFormField(productName.current);
  }

  function cancelEditing() {
    setEditing(null);
    clearImageFile();
    setActionError("");
    focusFormField(productName.current);
  }

  function reload() {
    lookups.reload();
    current.reload();
    archived.reload();
  }

  /** Files and labels need every match, not only the page on screen. */
  async function withEveryMatch(onLoaded: (matches: Product[]) => void) {
    if (!auth?.accessToken || isExporting) return;
    setActionError("");
    setIsExporting(true);
    try {
      const matches: Product[] = [];
      const limit = 100;
      let cursor: string | undefined;
      for (;;) {
        const page: Product[] = await api.products(auth.accessToken, { ...filter, view: "current", limit, cursor });
        matches.push(...page);
        if (page.length < limit) break;
        cursor = page[page.length - 1].id;
      }
      onLoaded(matches);
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setIsExporting(false);
    }
  }

  function exportProducts(matches: Product[]) {
    downloadCsv("storepilot-products.csv", [
      ["SKU", "Barcode", "Name", "Price", "Cost", "Stock", "Status"],
      ...matches.map((product) => [
        product.sku,
        product.barcode ?? "",
        product.name,
        product.price,
        product.cost ?? "",
        product.stock ?? 0,
        product.isActive ? "ACTIVE" : "INACTIVE",
      ]),
    ]);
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
        if (hasFieldChanges) await api.updateProduct(auth.accessToken, editing.productId, changes);
        if (imageFile) await api.uploadProductImage(auth.accessToken, editing.productId, imageFile.dataUrl);
        clearImageFile();
        setEditing(null);
        setSuccess("productUpdated");
      } else if (storeId) {
        const variantAttributes: Record<string, string> = {};
        if (form.variantSize.trim()) variantAttributes.size = form.variantSize.trim();
        if (form.variantColor.trim()) variantAttributes.color = form.variantColor.trim();
        const created = await api.createProduct(auth.accessToken, {
          name: form.name,
          sku: form.sku,
          barcode: form.barcode.trim() || undefined,
          imageUrl: form.imageUrl.trim() || undefined,
          preferredSupplierId: form.preferredSupplierId || undefined,
          categoryId: form.categoryId || undefined,
          price: Number(form.price),
          cost: form.cost ? Number(form.cost) : undefined,
          storeId,
          isActive: true,
          parentProductId: form.parentProduct?.id,
          variantAttributes: Object.keys(variantAttributes).length ? variantAttributes : undefined,
          isBundle: form.isBundle || undefined,
          bundleComponents: form.isBundle
            ? form.bundleComponents
                .flatMap(({ product, quantity }) =>
                  product ? [{ componentProductId: product.id, quantity: Math.max(1, Number(quantity) || 1) }] : [],
                )
            : undefined,
        });
        if (imageFile) await api.uploadProductImage(auth.accessToken, created.id, imageFile.dataUrl);
        clearImageFile();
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

  async function setArchived(id: string, isArchived: boolean) {
    if (!auth?.accessToken || isBusy || editing) return;
    setSuccess(null);
    setActionError("");
    setIsArchiving(true);
    try {
      await (isArchived ? api.archiveProduct : api.restoreProduct)(auth.accessToken, id);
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
      action={
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!products.length || isExporting}
            onClick={() => void withEveryMatch(exportProducts)}
            className="inline-flex min-h-11 items-center gap-2 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-foreground shadow-ui-control hover:bg-surface-muted disabled:opacity-50"
          >
            <Download size={16} aria-hidden="true" /> {t("exportCsv")}
          </button>
          <button
            type="button"
            disabled={!products.length || isExporting}
            onClick={() => (labels ? setLabels(null) : void withEveryMatch(setLabels))}
            className="inline-flex min-h-11 items-center gap-2 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-foreground shadow-ui-control hover:bg-surface-muted disabled:opacity-50"
          >
            <Printer size={16} /> {t("printLabels")}
          </button>
          {canEdit ? <PageAction disabled={isBusy || editing !== null} onClick={() => focusFormField(productName.current)}><Plus size={16} /> {t("addProduct")}</PageAction> : null}
        </div>
      }
    >
      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <Section title={t("productCatalog")}>
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <div className="min-w-56 flex-1 max-w-sm">
              <ProductSearchField onSearch={setSearch} />
            </div>
            <label className="flex min-w-44 flex-col gap-2 text-sm font-semibold text-foreground-secondary">
              <span>{t("category")}</span>
              <select
                aria-label={t("category")}
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="h-11 w-full rounded-md border border-control-border bg-surface px-3 text-sm font-normal text-foreground shadow-ui-field"
              >
                <option value="">{t("allCategories")}</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>{cat.name}</option>
                ))}
              </select>
            </label>
          </div>
          {canEdit && storeId ? (
            <div className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-ui-border/70 bg-surface-muted/40 p-2.5 text-xs">
              <input
                ref={categoryName}
                type="text"
                aria-label={t("categoryName")}
                placeholder={t("categoryName")}
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                className="h-8 rounded-md border border-control-border bg-surface px-2.5 text-xs text-foreground"
              />
              <button
                type="button"
                disabled={isBusy || !newCategoryName.trim()}
                onClick={async () => {
                  if (!auth?.accessToken || !storeId || !newCategoryName.trim()) return;
                  setActionError("");
                  try {
                    const name = newCategoryName.trim();
                    await (renamedCategoryId
                      ? api.updateCategory(auth.accessToken, renamedCategoryId, { name })
                      : api.createCategory(auth.accessToken, { name, storeId }));
                    setNewCategoryName("");
                    setRenamedCategoryId(null);
                    clearResourceCache("/categories");
                    reload();
                  } catch (err) {
                    setActionError(err instanceof ApiError ? err : t("requestFailed"));
                  }
                }}
                className="h-8 rounded-md border border-control-border bg-surface px-2.5 font-semibold text-primary hover:bg-surface-muted disabled:opacity-50"
              >
                {renamedCategoryId ? t("saveChanges") : `+ ${t("addCategory")}`}
              </button>
              {renamedCategoryId ? (
                <button
                  type="button"
                  onClick={() => {
                    setRenamedCategoryId(null);
                    setNewCategoryName("");
                  }}
                  className="h-8 px-2 font-semibold text-foreground-secondary hover:underline"
                >
                  {t("cancel")}
                </button>
              ) : null}
              {categories.map((cat) => (
                <span key={cat.id} className="inline-flex items-center gap-1 rounded-full border border-ui-border bg-surface px-2.5 py-0.5 font-medium text-foreground">
                  {cat.name}
                  <button
                    type="button"
                    aria-label={`${t("renameCategory")} ${cat.name}`}
                    aria-pressed={cat.id === renamedCategoryId}
                    onClick={() => {
                      setRenamedCategoryId(cat.id);
                      setNewCategoryName(cat.name);
                      categoryName.current?.focus();
                    }}
                    className="text-foreground-secondary hover:text-foreground"
                  >
                    <Pencil size={11} aria-hidden="true" />
                  </button>
                  {canArchive ? (
                    <button
                      type="button"
                      aria-label={`${t("delete")} ${cat.name}`}
                      onClick={async () => {
                        if (!auth?.accessToken) return;
                        try {
                          await api.deleteCategory(auth.accessToken, cat.id);
                          if (cat.id === renamedCategoryId) {
                            setRenamedCategoryId(null);
                            setNewCategoryName("");
                          }
                          clearResourceCache("/categories");
                          reload();
                        } catch (err) {
                          setActionError(err instanceof ApiError ? err : t("requestFailed"));
                        }
                      }}
                      className="text-danger hover:underline"
                    >
                      ×
                    </button>
                  ) : null}
                </span>
              ))}
            </div>
          ) : null}
          <ResourceState
            skeleton={<TableSkeleton columns={8} stackOnMobile />}
            isLoading={current.isLoading}
            error={current.error}
            isEmpty={!products.length}
            emptyTitle={t(query || categoryFilter ? "noMatchingProducts" : "empty")}
            emptyDescription={t(query || categoryFilter ? "noMatchingProductsDescription" : "emptyDescription")}
            forbiddenTitle={t("forbidden")}
            forbiddenDescription={t("forbiddenDescription")}
            errorTitle={t("requestFailed")}
            retryLabel={t("retry")}
            onRetry={current.reload}
          >
            <DataTable
              columns={[t("name"), t("sku"), t("price"), t("stock"), t("status"), ...(canEdit ? [t("actions")] : [])]}
              rows={products.map((product) => [
                <div key="name" className="flex items-center gap-2.5">
                  {product.imageUrl ? <ProductThumbnail key={product.imageUrl} name={product.name} url={product.imageUrl} /> : null}
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
                      <span>{product.name}</span>
                      {product.isBundle ? <Badge tone="blue">{t("productBundleBadge")}</Badge> : null}
                      {product.parentProductId ? <Badge tone="amber">{t("productVariantBadge")}</Badge> : null}
                    </div>
                    {product.variantAttributes && Object.keys(product.variantAttributes).length > 0 ? (
                      <div className="mt-0.5 text-xs text-foreground-secondary">
                        {Object.entries(product.variantAttributes).map(([k, v]) => `${k}: ${v}`).join(" · ")}
                      </div>
                    ) : null}
                  </div>
                </div>,
                product.sku ?? "-",
                formatCurrency(product.price),
                product.stock ?? 0,
                <Badge key="status" tone={product.isActive ? "emerald" : "slate"}>{product.isActive ? t("active") : t("inactive")}</Badge>,
                ...(canEdit ? [
                  <div key="actions" className="flex flex-wrap gap-1">
                    <button type="button" aria-label={`${t("editProduct")} ${product.name}`} disabled={isBusy || (editing !== null && editing.productId !== product.id)} onClick={() => startEditing(product)} className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 font-semibold whitespace-nowrap text-primary enabled:hover:bg-selected/40 disabled:opacity-50">
                      <Pencil size={14} /> {t("edit")}
                    </button>
                    {canArchive ? (
                      <button type="button" disabled={isBusy || editing !== null} onClick={() => setArchived(product.id, true)} className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 font-semibold whitespace-nowrap text-foreground-secondary enabled:hover:bg-surface-muted disabled:opacity-50">
                        <Archive size={14} /> {t("archive")}
                      </button>
                    ) : null}
                  </div>,
                ] : []),
              ])}
            />
          </ResourceState>
          <Pager {...current} label={t("productPages")} onChange={current.setPage} />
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
                  {t("barcode")}
                  <input value={form.barcode} onChange={(event) => changeField("barcode", event.target.value)} placeholder="8851234567890" className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground" />
                </label>
                <label className="block text-sm font-semibold text-foreground-secondary">
                  {t("productImageUrl")}
                  <input value={form.imageUrl} onChange={(event) => changeField("imageUrl", event.target.value)} placeholder="https://..." className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground" />
                </label>
                <div className="space-y-2">
                  <label className="block text-sm font-semibold text-foreground-secondary">
                    {t("productImageUpload")}
                    <input
                      ref={imageInput}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(event) => pickImageFile(event.target.files?.[0])}
                      className="mt-2 block w-full rounded-md border border-dashed border-control-border bg-surface p-2 text-xs text-foreground file:mr-2 file:rounded file:border-0 file:bg-surface-muted file:px-2.5 file:py-1 file:text-xs file:font-semibold"
                    />
                  </label>
                  {imageFile ? (
                    <div className="flex items-center gap-2 rounded-md border border-ui-border bg-surface-muted/60 p-2 text-xs">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={imageFile.dataUrl} alt={imageFile.name} className="h-9 w-9 rounded object-cover" />
                      <span className="min-w-0 flex-1 truncate font-medium text-foreground">{imageFile.name}</span>
                      <button type="button" onClick={clearImageFile} className="font-semibold text-danger hover:underline">
                        {t("cancel")}
                      </button>
                    </div>
                  ) : null}
                  {imageFileError ? <p className="text-xs font-medium text-danger">{imageFileError}</p> : null}
                </div>
                <label className="block text-sm font-semibold text-foreground-secondary">
                  {t("preferredSupplier")}
                  <select
                    value={form.preferredSupplierId}
                    onChange={(event) => changeField("preferredSupplierId", event.target.value)}
                    className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field px-3 text-sm text-foreground"
                  >
                    <option value="">—</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.leadTimeDays ?? 3}d)
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm font-semibold text-foreground-secondary">
                  {t("price")}
                  <input required type="number" step="0.01" min="0" value={form.price} onChange={(event) => changeField("price", event.target.value)} placeholder="14.50" className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground" />
                </label>
                <label className="block text-sm font-semibold text-foreground-secondary">
                  {t("cost")}
                  <input required={editing !== null} type="number" step="0.01" min="0" value={form.cost} onChange={(event) => changeField("cost", event.target.value)} placeholder="8.00" className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground" />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block text-sm font-semibold text-foreground-secondary">
                    {t("variantSize")}
                    <input value={form.variantSize} onChange={(event) => changeField("variantSize", event.target.value)} placeholder="M / L" className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground" />
                  </label>
                  <label className="block text-sm font-semibold text-foreground-secondary">
                    {t("variantColor")}
                    <input value={form.variantColor} onChange={(event) => changeField("variantColor", event.target.value)} placeholder="Black" className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground" />
                  </label>
                </div>
                {!editing ? (
                  <>
                    <SearchPicker
                      label={t("parentProduct")}
                      selected={form.parentProduct}
                      placeholder={t("noParentProduct")}
                      noneLabel={t("noParentProduct")}
                      describe={(product) => product.sku}
                      load={loadParents}
                      onPick={(product) => changeField("parentProduct", product)}
                      className={pickerClass}
                    />
                    <label className="flex items-center gap-2 text-sm font-semibold text-foreground-secondary">
                      <input type="checkbox" checked={form.isBundle} onChange={(event) => changeField("isBundle", event.target.checked)} className="h-4 w-4 rounded border-control-border" />
                      {t("bundleKitToggle")}
                    </label>
                    {form.isBundle ? (
                      <div className="space-y-2">
                        {form.bundleComponents.map((row, idx) => (
                          <div key={idx} className="grid grid-cols-[1fr_72px_auto] items-end gap-2">
                            <SearchPicker
                              label={`${t("bundleComponent")} #${idx + 1}`}
                              selected={row.product}
                              placeholder={t("selectProduct")}
                              disabledIds={new Set(form.bundleComponents.flatMap(({ product }) => (product ? [product.id] : [])))}
                              describe={(product) => product.sku}
                              load={loadComponents}
                              onPick={(product) =>
                                changeField(
                                  "bundleComponents",
                                  form.bundleComponents.map((item, i) => (i === idx ? { ...item, product } : item)),
                                )
                              }
                              className={pickerClass}
                            />
                            <label className="block text-xs font-semibold text-foreground-secondary">
                              {t("quantity")}
                              <input
                                type="number"
                                min="1"
                                step="1"
                                value={row.quantity}
                                onChange={(event) =>
                                  changeField(
                                    "bundleComponents",
                                    form.bundleComponents.map((item, i) =>
                                      i === idx ? { ...item, quantity: event.target.value } : item,
                                    ),
                                  )
                                }
                                className="mt-1 h-10 w-full rounded-md border border-control-border bg-surface px-2 text-xs text-foreground"
                              />
                            </label>
                            {form.bundleComponents.length > 1 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  changeField(
                                    "bundleComponents",
                                    form.bundleComponents.filter((_, i) => i !== idx),
                                  )
                                }
                                className="h-10 px-2 text-xs font-semibold text-danger"
                              >
                                ×
                              </button>
                            ) : null}
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() =>
                            changeField("bundleComponents", [
                              ...form.bundleComponents,
                              { product: null, quantity: "1" },
                            ])
                          }
                          className="text-xs font-semibold text-primary hover:underline"
                        >
                          + {t("addOrderItem")}
                        </button>
                      </div>
                    ) : null}
                  </>
                ) : null}
                {editing ? (
                  <Field
                    label={t("priceChangeReason")}
                    placeholder="Supplier cost / seasonal promo"
                    value={priceChangeReason}
                    onChange={(event) => setPriceChangeReason(event.target.value)}
                  />
                ) : null}
                <label className="block text-sm font-semibold">
                  {t("category")}
                  <select
                    value={form.categoryId}
                    onChange={(e) => changeField("categoryId", e.target.value)}
                    className="mt-1 h-10 w-full rounded-md border border-control-border bg-surface px-3 text-sm text-foreground"
                  >
                    <option value="">—</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>{cat.name}</option>
                    ))}
                  </select>
                </label>
              </fieldset>
              <RequestErrorNotice error={actionError || lookups.error} />
              {success ? <p role="status" className="rounded-md bg-success-surface px-3 py-2 text-sm font-medium text-success">{t(success)}</p> : null}
              <div className="flex gap-2">
                <button type="submit" disabled={isBusy || (editing ? !hasChanges : !storeId)} className="ui-primary-depth h-10 flex-1 rounded-md bg-primary px-3 text-sm font-bold text-primary-foreground transition enabled:hover:bg-primary-hover disabled:opacity-60">{t(isSaving ? "loading" : editing ? "saveChanges" : "saveProduct")}</button>
                {editing ? (
                  <button type="button" disabled={isBusy} onClick={cancelEditing} className="h-10 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-foreground-secondary shadow-ui-control enabled:hover:bg-surface-muted disabled:opacity-60">
                    {t("cancel")}
                  </button>
                ) : null}
              </div>
            </form>
            {editing ? <ProductPriceHistoryBox productId={editing.productId} /> : null}
          </Section>
        ) : (
          <Section title={t("productDetails")}>
            <EmptyState title={t("readOnly")} description={t("forbiddenDescription")} />
          </Section>
        )}
      </div>

      {labels ? (
        <div className="mt-6">
          <Section
            title={t("printLabels")}
            aside={
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-ui-border bg-surface px-2.5 text-xs font-semibold text-primary"
              >
                <Printer size={14} /> {t("printReport")}
              </button>
            }
          >
            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {labels.map((product) => (
                <div key={product.id} className="rounded-md border border-dashed border-ui-border bg-surface p-3 text-center">
                  <div className="truncate text-xs font-bold text-foreground">{product.name}</div>
                  <div className="mt-1 text-base font-extrabold text-primary tabular-nums">{formatCurrency(product.price)}</div>
                  <div className="mt-1 font-mono text-[11px] tracking-widest text-foreground-secondary">
                    {product.barcode || product.sku}
                  </div>
                </div>
              ))}
            </div>
          </Section>
        </div>
      ) : null}

      {canEdit && auth?.accessToken && storeId ? (
        <div className="mt-6">
          <BulkPriceAdjustmentCard
            accessToken={auth.accessToken}
            storeId={storeId}
            categories={categories}
            onUpdated={() => {
              clearResourceCache("/products");
              reload();
            }}
          />
        </div>
      ) : null}

      {canEdit && auth?.accessToken && storeId ? (
        <div className="mt-6">
          <ProductCsvImport
            accessToken={auth.accessToken}
            storeId={storeId}
            branches={branches}
            defaultBranchId={defaultBranchId}
            onImported={reload}
          />
        </div>
      ) : null}

      {!query || archived.items.length ? (
        <div className="mt-6">
          <Section title={t("archivedProducts")}>
            <ResourceState
              skeleton={<TableSkeleton columns={canArchive ? 4 : 3} rows={3} />}
              isLoading={archived.isLoading}
              error={archived.error}
              isEmpty={!archived.items.length}
              emptyTitle={t("noArchivedProducts")}
              emptyDescription={t("noArchivedProductsDescription")}
              forbiddenTitle={t("forbidden")}
              forbiddenDescription={t("forbiddenDescription")}
              errorTitle={t("requestFailed")}
              retryLabel={t("retry")}
              onRetry={archived.reload}
            >
              <DataTable
                columns={[t("name"), t("sku"), t("stock"), ...(canArchive ? [t("actions")] : [])]}
                rows={archived.items.map((product) => [
                  product.name,
                  product.sku,
                  product.stock ?? 0,
                  ...(canArchive
                    ? [
                        <button
                          key="restore"
                          type="button"
                          disabled={isBusy || Boolean(editing)}
                          onClick={() => void setArchived(product.id, false)}
                          className="inline-flex min-h-11 items-center gap-1 font-semibold text-primary hover:underline disabled:opacity-50"
                        >
                          <ArchiveRestore size={14} aria-hidden="true" /> {t("restore")}
                        </button>,
                      ]
                    : []),
                ])}
              />
            </ResourceState>
            <Pager {...archived} label={t("archivedProductPages")} onChange={archived.setPage} />
          </Section>
        </div>
      ) : null}
    </DashboardShell>
  );
}

function ProductPriceHistoryBox({ productId }: { productId: string }) {
  const { t } = usePreferences();
  const load = useCallback((token: string) => api.productPriceHistory(token, productId), [productId]);
  const { data } = useApiResource(load);
  if (!data?.length) return null;
  return (
    <div className="mt-5 border-t border-ui-border pt-4">
      <h3 className="text-xs font-bold uppercase tracking-wider text-foreground-secondary">
        {t("priceHistoryTitle")}
      </h3>
      <ul className="mt-2 space-y-2 text-xs">
        {data.slice(0, 6).map((entry) => (
          <li key={entry.id} className="rounded-md border border-ui-border/70 bg-surface-muted/50 px-2.5 py-1.5">
            <div className="font-semibold text-foreground">
              {formatCurrency(entry.oldPrice)} → {formatCurrency(entry.newPrice)} · Cost {formatCurrency(entry.oldCost)} → {formatCurrency(entry.newCost)}
            </div>
            <div className="text-foreground-secondary">
              {entry.reason || "Update"} · {new Date(entry.createdAt).toLocaleDateString()}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function BulkPriceAdjustmentCard({
  accessToken,
  storeId,
  categories,
  onUpdated,
}: {
  accessToken: string;
  storeId: string;
  categories: Category[];
  onUpdated: () => void;
}) {
  const { t } = usePreferences();
  const [categoryId, setCategoryId] = useState("");
  const [mode, setMode] = useState<"PERCENTAGE" | "FIXED">("PERCENTAGE");
  const [delta, setDelta] = useState("5");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | string>("");
  const [result, setResult] = useState<string>("");

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const numericDelta = Number(delta);
    if (!Number.isFinite(numericDelta) || numericDelta === 0 || reason.trim().length < 2) return;
    setBusy(true);
    setError("");
    setResult("");
    try {
      const res = await api.bulkUpdateProductPrice(accessToken, {
        storeId,
        categoryId: categoryId || undefined,
        mode,
        delta: numericDelta,
        reason: reason.trim(),
      });
      setResult(`${t("bulkPriceUpdated")}: ${res.updatedCount}`);
      setReason("");
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title={t("bulkPriceTitle")}>
      <form onSubmit={handleSubmit} className="grid gap-3 md:grid-cols-[180px_130px_130px_1fr_auto] md:items-end">
        <label className="block text-sm font-semibold">
          {t("category")}
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="mt-1 h-10 w-full rounded-md border border-control-border bg-surface px-2.5 text-sm text-foreground"
          >
            <option value="">{t("allCategories")}</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>{cat.name}</option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-semibold">
          Mode
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as "PERCENTAGE" | "FIXED")}
            className="mt-1 h-10 w-full rounded-md border border-control-border bg-surface px-2.5 text-sm text-foreground"
          >
            <option value="PERCENTAGE">%</option>
            <option value="FIXED">+/-</option>
          </select>
        </label>
        <Field
          label={mode === "PERCENTAGE" ? "Delta (%)" : "Delta"}
          type="number"
          step="0.01"
          value={delta}
          onChange={(e) => setDelta(e.target.value)}
          required
        />
        <Field
          label={t("priceChangeReason")}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
        />
        <button
          type="submit"
          disabled={busy || reason.trim().length < 2}
          className="ui-primary-depth h-10 rounded-md bg-primary px-4 text-sm font-bold text-primary-foreground enabled:hover:bg-primary-hover disabled:opacity-60"
        >
          {busy ? t("loading") : t("bulkPriceApply")}
        </button>
      </form>
      <RequestErrorNotice error={error} className="mt-3" />
      {result ? (
        <p role="status" className="mt-3 rounded-md bg-success-surface px-3 py-2 text-sm font-medium text-success">
          {result}
        </p>
      ) : null}
    </Section>
  );
}

function ProductThumbnail({ name, url }: { name: string; url: string }) {
  const { t } = usePreferences();
  const [requested, setRequested] = useState(false);
  const src = resolveProductImageUrl(url) ?? url;
  const managed = /-[a-f0-9-]{36}-detail\.webp$/.test(src);
  if (!managed && !requested) {
    return <button type="button" className="grid h-8 w-8 shrink-0 place-items-center rounded border border-ui-border" aria-label={t("loadProductImage") + " " + name} onClick={() => setRequested(true)}>
      <ImageIcon size={16} aria-hidden="true" />
    </button>;
  }
  const thumb = managed ? src.replace(/detail\.webp$/, "thumb.webp") : src;
  const card = src.replace(/detail\.webp$/, "card.webp");
  // Uploaded variants are already resized. Never proxy arbitrary vendor URLs.
  // eslint-disable-next-line @next/next/no-img-element
  return <img key={src} src={thumb} srcSet={managed ? `${thumb} 64w, ${card} 320w` : undefined}
    sizes={managed ? "32px" : undefined} width={32} height={32} loading="lazy" decoding="async" alt={name}
    onError={({ currentTarget }) => {
      if (managed && currentTarget.srcset) {
        currentTarget.removeAttribute("srcset");
        currentTarget.src = card;
      } else currentTarget.hidden = true;
    }}
    className="h-8 w-8 shrink-0 rounded border border-ui-border object-cover" />;
}
