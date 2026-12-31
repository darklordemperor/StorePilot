import { Archive, Pencil } from "lucide-react";
import { Badge, DataTable, Section } from "@/components/dashboard-ui";
import { TableSkeleton } from "@/components/skeleton";
import { ResourceState } from "@/components/resource-state";
import { Pager } from "@/components/pager";
import { api, ApiError } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import { clearResourceCache } from "@/lib/use-api-resource";
import { ProductSearchField } from "@/components/product-search-field";
import { ProductThumbnail } from "./product-tools";
import type { useProductsModel } from "./use-products-model";

type Props = ReturnType<typeof useProductsModel>["productCatalog"];

export function ProductCatalog(props: Props) {
  const {
    t,
    query,
    setSearch,
    categoryFilter,
    setCategoryFilter,
    current,
    products,
    categories,
    canEdit,
    canArchive,
    editing,
    isBusy,
    startEditing,
    setArchived,
  } = props;
  return (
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
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <CategoryManager {...props} />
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
              {product.imageUrl ? (
                <ProductThumbnail key={product.imageUrl} name={product.name} url={product.imageUrl} />
              ) : null}
              <div>
                <div className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
                  <span>{product.name}</span>
                  {product.isBundle ? <Badge tone="blue">{t("productBundleBadge")}</Badge> : null}
                  {product.parentProductId ? <Badge tone="amber">{t("productVariantBadge")}</Badge> : null}
                </div>
                {product.variantAttributes && Object.keys(product.variantAttributes).length > 0 ? (
                  <div className="mt-0.5 text-xs text-foreground-secondary">
                    {Object.entries(product.variantAttributes)
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(" · ")}
                  </div>
                ) : null}
              </div>
            </div>,
            product.sku ?? "-",
            formatCurrency(product.price),
            product.stock ?? 0,
            <Badge key="status" tone={product.isActive ? "emerald" : "slate"}>
              {product.isActive ? t("active") : t("inactive")}
            </Badge>,
            ...(canEdit
              ? [
                  <div key="actions" className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      aria-label={`${t("editProduct")} ${product.name}`}
                      disabled={isBusy || (editing !== null && editing.productId !== product.id)}
                      onClick={() => startEditing(product)}
                      className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 font-semibold whitespace-nowrap text-primary enabled:hover:bg-selected/40 disabled:opacity-50"
                    >
                      <Pencil size={14} /> {t("edit")}
                    </button>
                    {canArchive ? (
                      <button
                        type="button"
                        disabled={isBusy || editing !== null}
                        onClick={() => setArchived(product.id, true)}
                        className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 font-semibold whitespace-nowrap text-foreground-secondary enabled:hover:bg-surface-muted disabled:opacity-50"
                      >
                        <Archive size={14} /> {t("archive")}
                      </button>
                    ) : null}
                  </div>,
                ]
              : []),
          ])}
        />
      </ResourceState>
      <Pager {...current} label={t("productPages")} onChange={current.setPage} />
    </Section>
  );
}

function CategoryManager({
  auth,
  t,
  newCategoryName,
  setNewCategoryName,
  renamedCategoryId,
  setRenamedCategoryId,
  categories,
  canEdit,
  canArchive,
  setActionError,
  categoryName,
  storeId,
  isBusy,
  reload,
}: Props) {
  return (
    <>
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
            <span
              key={cat.id}
              className="inline-flex items-center gap-1 rounded-full border border-ui-border bg-surface px-2.5 py-0.5 font-medium text-foreground"
            >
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
    </>
  );
}
