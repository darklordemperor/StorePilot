"use client";

import { Download, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { DashboardShell } from "@/components/dashboard-shell";
import { DataTable, PageAction, Section } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { SupplierScorecardPanel } from "@/components/supplier-scorecard-panel";
import { api, ApiError, type PurchaseOrderQuery } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency } from "@/lib/dashboard-data";
import { canManage } from "@/lib/roles";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import { PurchaseOrderEditor } from "./purchase-order-editor";
import { PurchaseOrderPanel } from "./purchase-order-panel";
import {
  purchaseFieldClass,
  purchaseSecondaryButton,
  PurchaseStatusBadge,
  usePurchasingResourceLabels,
} from "./purchasing-ui";
import { SupplierManager } from "./supplier-manager";

const pageSize = 20;

export default function PurchasingPage() {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const { defaultBranchId } = useStoreContext();
  const [screen, setScreen] = useState<"orders" | "create" | "suppliers">("orders");
  const [prefill, setPrefill] = useState<{ branchId?: string; productId?: string; quantity?: string } | null>(null);
  const [selected, setSelected] = useState<{ id: string; created: boolean } | null>(null);
  const [revision, setRevision] = useState(0);
  const [autoBusy, setAutoBusy] = useState(false);
  const [autoNotice, setAutoNotice] = useState("");
  const manager = canManage(auth?.user.role);

  async function handleAutoGeneratePos() {
    if (!auth?.accessToken || autoBusy) return;
    setAutoBusy(true);
    setAutoNotice("");
    try {
      const [branches, suppliers] = await Promise.all([api.branches(auth.accessToken), api.suppliers(auth.accessToken)]);
      const targetBranchId = defaultBranchId || branches[0]?.id;
      if (!targetBranchId) return;
      const res = await api.generateLowStockPos(auth.accessToken, {
        branchId: targetBranchId,
        fallbackSupplierId: suppliers[0]?.id,
      });
      clearResourceCache("/purchase-orders");
      setRevision((current) => current + 1);
      setAutoNotice(`${t("generateLowStockPos")}: ${res.createdCount} PO(s)`);
    } catch (err) {
      setAutoNotice(err instanceof ApiError ? err.message : t("requestFailed"));
    } finally {
      setAutoBusy(false);
    }
  }

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("create") !== "1") return;
    const nextPrefill = {
      branchId: params.get("branchId") ?? undefined,
      productId: params.get("productId") ?? undefined,
      quantity: params.get("qty") ?? undefined,
    };
    queueMicrotask(() => {
      setPrefill(nextPrefill);
      setScreen("create");
    });
  }, []);

  return (
    <DashboardShell
      title={t("purchases")}
      description={t("purchasesDescription")}
      action={
        manager ? (
          <>
            {screen !== "orders" ? (
              <button type="button" className={purchaseSecondaryButton} onClick={() => setScreen("orders")}>
                {t("purchaseOrders")}
              </button>
            ) : null}
            {screen !== "suppliers" ? (
              <button
                type="button"
                className={purchaseSecondaryButton}
                onClick={() => setScreen("suppliers")}
              >
                {t("manageSuppliers")}
              </button>
            ) : null}
            {screen !== "create" ? (
              <>
                <button
                  type="button"
                  disabled={autoBusy}
                  className={purchaseSecondaryButton}
                  onClick={() => void handleAutoGeneratePos()}
                >
                  <Sparkles size={14} aria-hidden="true" /> {autoBusy ? t("loading") : t("generateLowStockPos")}
                </button>
                <PageAction onClick={() => setScreen("create")}>{t("createPurchaseOrder")}</PageAction>
              </>
            ) : null}
          </>
        ) : null
      }
    >
      <div className="space-y-6">
        {autoNotice ? (
          <p role="status" className="rounded-md bg-success-surface px-3 py-2 text-sm font-medium text-success">
            {autoNotice}
          </p>
        ) : null}
        {manager && screen === "suppliers" ? (
          <div className="space-y-6">
            <SupplierManager />
            <SupplierScorecardPanel />
          </div>
        ) : null}
        {manager && screen === "create" ? (
          <PurchaseOrderEditor
            initialBranchId={prefill?.branchId}
            initialProductId={prefill?.productId}
            initialQuantity={prefill?.quantity}
            onCreated={(order) => {
              setPrefill(null);
              setSelected({ id: order.id, created: true });
              setRevision((current) => current + 1);
              setScreen("orders");
            }}
          />
        ) : null}
        {screen === "orders" || !manager ? (
          <>
            {selected ? (
              <PurchaseOrderPanel
                key={selected.id}
                id={selected.id}
                created={selected.created}
                close={() => setSelected(null)}
                onReceived={() => setRevision((current) => current + 1)}
              />
            ) : null}
            <PurchaseOrderQueue revision={revision} select={(id) => setSelected({ id, created: false })} />
          </>
        ) : null}
      </div>
    </DashboardShell>
  );
}

function PurchaseOrderQueue({ revision, select }: { revision: number; select: (id: string) => void }) {
  const { t } = usePreferences();
  const labels = usePurchasingResourceLabels();
  const branches = useApiResource(api.branches);
  const [view, setView] = useState<PurchaseOrderQuery["view"]>("awaiting");
  const [branchId, setBranchId] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const load = useCallback(
    (token: string) =>
      api.purchaseOrders(token, { view, branchId, search, offset: page * pageSize, limit: pageSize + 1 }),
    [view, branchId, search, page],
  );
  const orders = useApiResource(load, revision);

  function searchOrders(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearch(String(new FormData(event.currentTarget).get("search") ?? "").trim());
    setPage(0);
  }

  return (
    <Section
      title={t("purchaseOrders")}
      aside={
        orders.data?.length ? (
          <button
            type="button"
            className={purchaseSecondaryButton}
            onClick={() =>
              downloadCsv("storepilot-purchase-orders.csv", [
                ["Order Number", "Supplier", "Branch", "Remaining Qty", "Total", "Status", "Created At"],
                ...(orders.data ?? []).slice(0, pageSize).map((order) => [
                  order.orderNumber,
                  order.supplier.name,
                  order.branch.name,
                  order.remainingQuantity,
                  order.totalAmount,
                  order.status,
                  order.createdAt,
                ]),
              ])
            }
          >
            <Download size={16} aria-hidden="true" /> {t("exportCsv")}
          </button>
        ) : null
      }
    >
      <div className="mb-4 grid gap-3 lg:grid-cols-3">
        <label className="block min-w-0 text-sm font-semibold">
          {t("status")}
          <select
            value={view ?? ""}
            className={purchaseFieldClass}
            onChange={(event) => {
              setView((event.target.value || undefined) as PurchaseOrderQuery["view"]);
              setPage(0);
            }}
          >
            <option value="awaiting">{t("purchaseAwaitingDelivery")}</option>
            <option value="received">{t("purchaseReceived")}</option>
            <option value="cancelled">{t("purchaseCancelled")}</option>
            <option value="">{t("purchaseAllOrders")}</option>
          </select>
        </label>
        <label className="block min-w-0 text-sm font-semibold">
          {t("branch")}
          <select
            value={branchId}
            className={purchaseFieldClass}
            disabled={branches.isLoading || Boolean(branches.error)}
            onChange={(event) => {
              setBranchId(event.target.value);
              setPage(0);
            }}
          >
            <option value="">{t("allBranches")}</option>
            {branches.data?.map((item) => (
              <option key={item.id} value={item.id}>
                {item.store?.name ? `${item.store.name} · ${item.name}` : item.name}
              </option>
            ))}
          </select>
        </label>
        <form className="min-w-0" role="search" onSubmit={searchOrders}>
          <label className="block text-sm font-semibold" htmlFor="purchase-search">
            {t("searchOrders")}
          </label>
          <div className="mt-1 flex gap-2">
            <input
              id="purchase-search"
              className={`${purchaseFieldClass} mt-0`}
              type="search"
              name="search"
              placeholder={t("searchPurchases")}
            />
            <button className={purchaseSecondaryButton} type="submit">
              {t("searchOrders")}
            </button>
          </div>
        </form>
      </div>
      <ResourceState
        skeleton={<TableSkeleton columns={7} stackOnMobile />}
        {...labels}
        isLoading={orders.isLoading}
        error={orders.error}
        isEmpty={!orders.data?.length}
        emptyTitle={t("noPurchaseOrders")}
        emptyDescription={t("noPurchaseOrdersDescription")}
        onRetry={orders.reload}
      >
        <DataTable
          stackOnMobile
          columns={[
            t("purchaseOrderNumber"),
            t("supplier"),
            t("branch"),
            t("purchaseQtyRemaining"),
            t("total"),
            t("status"),
            t("actions"),
          ]}
          rows={(orders.data ?? []).slice(0, pageSize).map((order) => [
            <strong key="number">{order.orderNumber}</strong>,
            order.supplier.name,
            order.branch.name,
            order.remainingQuantity,
            formatCurrency(order.totalAmount),
            <div key="status" className="flex flex-col items-start gap-1">
              <PurchaseStatusBadge status={order.status} />
              {(order.status === "ORDERED" || order.status === "PARTIALLY_RECEIVED") && order.supplier.leadTimeDays !== undefined ? (
                <span className="text-[11px] font-medium text-foreground-secondary">
                  {t("estimatedArrival")}:{" "}
                  {new Date(Date.parse(order.createdAt) + (order.promisedDays ?? order.supplier.leadTimeDays) * 86_400_000).toLocaleDateString()}
                </span>
              ) : null}
            </div>,
            <button
              key="details"
              type="button"
              className={purchaseSecondaryButton}
              onClick={() => select(order.id)}
              aria-label={`${t("purchaseOrderDetails")} ${order.orderNumber}`}
            >
              {t("purchaseOrderDetails")}
            </button>,
          ])}
        />
      </ResourceState>
      {page > 0 || (orders.data?.length ?? 0) > pageSize ? (
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className={purchaseSecondaryButton}
            onClick={() => setPage((current) => current - 1)}
            disabled={page === 0 || orders.isLoading}
          >
            {t("purchasePreviousPage")}
          </button>
          <button
            type="button"
            className={purchaseSecondaryButton}
            onClick={() => setPage((current) => current + 1)}
            disabled={(orders.data?.length ?? 0) <= pageSize || orders.isLoading}
          >
            {t("purchaseNextPage")}
          </button>
        </div>
      ) : null}
    </Section>
  );
}
