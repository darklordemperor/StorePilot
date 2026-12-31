"use client";

import { StoreWorkspaceLoading } from "@/components/store-workspace-loading";
import { useStoreContext } from "@/components/store-context-provider";

import { ArchiveRestore, Download, Plus, Printer } from "lucide-react";
import { DashboardShell } from "@/components/dashboard-shell";
import { DataTable, PageAction, Section } from "@/components/dashboard-ui";
import { TableSkeleton } from "@/components/skeleton";
import { ResourceState } from "@/components/resource-state";
import { Pager } from "@/components/pager";
import { ProductCsvImport } from "./product-csv-import";
import { formatCurrency } from "@/lib/dashboard-data";
import { focusFormField } from "@/lib/focus-form-field";
import { clearResourceCache } from "@/lib/use-api-resource";
import { BulkPriceAdjustmentCard } from "./product-tools";
import { useProductsModel } from "./use-products-model";

import { ProductCatalog } from "./product-catalog";
import { ProductEditor } from "./product-editor";

export default function ProductsPage() {
  const { activeStoreId, loadingStores } = useStoreContext();
  if (loadingStores) return <StoreWorkspaceLoading title="products" description="productDescription" />;
  return <ProductsWorkspace key={activeStoreId} />;
}

function ProductsWorkspace() {
  const model = useProductsModel();
  const {
    auth,
    t,
    defaultBranchId,
    products,
    categories,
    branches,
    canEdit,
    editing,
    labels,
    setLabels,
    isExporting,
    productName,
    storeId,
    isBusy,
    reload,
    withEveryMatch,
    exportProducts,
  } = model;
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
          {canEdit ? (
            <PageAction disabled={isBusy || editing !== null} onClick={() => focusFormField(productName.current)}>
              <Plus size={16} /> {t("addProduct")}
            </PageAction>
          ) : null}
        </div>
      }
    >
      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <ProductCatalog {...model.productCatalog} />

        <ProductEditor {...model.productEditor} />
      </div>

      <ProductLabels {...model.productLabels} />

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

      <ArchivedProducts {...model.archivedProducts} />
    </DashboardShell>
  );
}

function ProductLabels({ t, labels }: ReturnType<typeof useProductsModel>["productLabels"]) {
  return (
    <>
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
                <div
                  key={product.id}
                  className="rounded-md border border-dashed border-ui-border bg-surface p-3 text-center"
                >
                  <div className="truncate text-xs font-bold text-foreground">{product.name}</div>
                  <div className="mt-1 text-base font-extrabold text-primary tabular-nums">
                    {formatCurrency(product.price)}
                  </div>
                  <div className="mt-1 font-mono text-[11px] tracking-widest text-foreground-secondary">
                    {product.barcode || product.sku}
                  </div>
                </div>
              ))}
            </div>
          </Section>
        </div>
      ) : null}
    </>
  );
}

function ArchivedProducts({
  t,
  query,
  archived,
  canArchive,
  editing,
  isBusy,
  setArchived,
}: ReturnType<typeof useProductsModel>["archivedProducts"]) {
  return (
    <>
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
    </>
  );
}
