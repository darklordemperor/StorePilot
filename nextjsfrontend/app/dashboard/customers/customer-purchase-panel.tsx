"use client";

import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { LoadingState, SkeletonBlock, TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { Badge, DataTable, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ResourceState } from "@/components/resource-state";
import { api, ApiError } from "@/lib/api";
import { formatCurrency, formatDateTime } from "@/lib/dashboard-data";
import { canManage } from "@/lib/roles";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import { customerButton, useCustomerResourceLabels } from "./customer-ui";

const pageSize = 10;

export function CustomerPurchasePanel({
  customer,
  onClose,
}: {
  customer: { id: string; name: string };
  onClose: () => void;
}) {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const labels = useCustomerResourceLabels();
  const canAdjustPoints = canManage(auth?.user.role);
  const [page, setPage] = useState(0);
  const [pointsDelta, setPointsDelta] = useState("10");
  const [pointsNote, setPointsNote] = useState("");
  const [adjustingPoints, setAdjustingPoints] = useState(false);
  const [pointsError, setPointsError] = useState<ApiError | string>("");
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const customerId = customer.id;
  const load = useCallback(
    (token: string) => api.customerPurchases(token, customerId, { limit: pageSize, offset: page * pageSize }),
    [customerId, page],
  );
  const loadPoints = useCallback(
    (token: string) => api.customerPoints(token, customerId),
    [customerId],
  );
  const history = useApiResource(load);
  const points = useApiResource(loadPoints);

  async function handleAdjustPoints(event: FormEvent) {
    event.preventDefault();
    const delta = Number(pointsDelta);
    if (!auth?.accessToken || adjustingPoints || !Number.isInteger(delta) || delta === 0) return;
    setAdjustingPoints(true);
    setPointsError("");
    try {
      await api.adjustCustomerPoints(auth.accessToken, customerId, {
        points: delta,
        note: pointsNote.trim() || undefined,
      });
      setPointsDelta("10");
      setPointsNote("");
      clearResourceCache("/customers");
      points.reload();
    } catch (err) {
      setPointsError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setAdjustingPoints(false);
    }
  }

  useEffect(() => {
    const panel = dialog.current;
    if (panel && !panel.open) panel.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={title}
      onClose={onClose}
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto overscroll-contain bg-surface text-foreground shadow-ui-feature backdrop:bg-black/45 sm:max-w-3xl sm:border-l sm:border-ui-border"
    >
      <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-ui-border bg-surface p-4 shadow-ui-control sm:px-6">
        <div className="min-w-0">
          <h2 id={title} className="text-xl font-bold">
            {t("customerPurchaseHistory")}
          </h2>
          <p className="mt-1 wrap-anywhere text-sm font-semibold text-foreground-secondary">
            {history.data?.customer.name ?? customer.name}
          </p>
        </div>
        <button type="button" className={customerButton} onClick={() => dialog.current?.close()}>
          {t("close")}
        </button>
      </header>
      <div className="space-y-4 p-4 sm:p-6">
        {history.isLoading && !history.data ? <LoadingState><SkeletonBlock className="h-20 w-full" /></LoadingState> : null}
        {history.data ? (
          <dl className="grid gap-3 rounded-lg border border-ui-border bg-surface-muted p-4 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-foreground-secondary">{t("customerStore")}</dt>
              <dd className="mt-1 font-bold">{history.data.customer.store.name}</dd>
            </div>
            <div>
              <dt className="text-foreground-secondary">{t("customerPurchaseCount")}</dt>
              <dd className="mt-1 font-bold">{history.data.purchases}</dd>
            </div>
            <div>
              <dt className="text-foreground-secondary">{t("customerNetSpend")}</dt>
              <dd className="mt-1 font-bold">{formatCurrency(history.data.netSpend)}</dd>
            </div>
            <div>
              <dt className="text-foreground-secondary">{t("loyaltyPoints")}</dt>
              <dd className="mt-1 font-bold tabular-nums">{points.data ? `${points.data.balance} pts` : "—"}</dd>
            </div>
          </dl>
        ) : null}
        <Section title={t("salesOrders")}>
          <ResourceState
            skeleton={<TableSkeleton columns={6} stackOnMobile />}
            {...labels}
            isLoading={history.isLoading}
            error={history.error}
            isEmpty={!history.data?.items.length}
            emptyTitle={t("customerNoPurchases")}
            emptyDescription={t("customerNoPurchasesDescription")}
            onRetry={history.reload}
          >
            <DataTable
              stackOnMobile
              columns={[t("order"), t("branch"), t("status"), t("total"), t("refundAmount"), t("orderItems")]}
              rows={(history.data?.items ?? []).map((order) => [
                <div key="order">
                  <strong>{order.orderNumber}</strong>
                  <time dateTime={order.createdAt} className="block text-xs text-foreground-secondary">
                    {formatDateTime(order.createdAt)}
                  </time>
                </div>,
                order.branch.name,
                <Badge
                  key="status"
                  tone={
                    order.status === "REFUNDED"
                      ? "rose"
                      : order.items.some((item) => item.refundedQuantity > 0)
                        ? "amber"
                        : "emerald"
                  }
                >
                  {t(
                    order.status === "REFUNDED"
                      ? "orderRefunded"
                      : order.items.some((item) => item.refundedQuantity > 0)
                        ? "partialRefunded"
                        : "completed",
                  )}
                </Badge>,
                formatCurrency(order.totalAmount),
                formatCurrency(order.refundedAmount),
                order.items.length ? (
                  <details key="items">
                    <summary className="cursor-pointer text-primary">
                      {t("orderItems")} ({order.items.length})
                    </summary>
                    <ul className="mt-2 space-y-2 text-xs text-foreground-secondary">
                      {order.items.map((item) => (
                        <li key={item.id}>
                          <strong>{item.product.name}</strong> × {item.quantity}
                          {item.refundedQuantity ? (
                            <span className="block">
                              {t("refundHistoryUnits")} {item.refundedQuantity}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : (
                  "—"
                ),
              ])}
            />
          </ResourceState>
          {page > 0 || (history.data?.total ?? 0) > pageSize ? (
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className={customerButton}
                disabled={page === 0 || history.isLoading}
                onClick={() => setPage((current) => current - 1)}
              >
                {t("previousPage")}
              </button>
              <button
                type="button"
                className={customerButton}
                disabled={history.isLoading || (page + 1) * pageSize >= (history.data?.total ?? 0)}
                onClick={() => setPage((current) => current + 1)}
              >
                {t("nextPage")}
              </button>
            </div>
          ) : null}
        </Section>
        <Section title={t("loyaltyLedgerTitle")}>
          <RequestErrorNotice error={pointsError || points.error} className="mb-3" />
          {canAdjustPoints ? (
            <form onSubmit={handleAdjustPoints} className="mb-4 flex flex-wrap items-end gap-2">
              <label className="block text-xs font-semibold text-foreground-secondary">
                {t("pointsDelta")}
                <input
                  type="number"
                  step="1"
                  required
                  value={pointsDelta}
                  onChange={(e) => setPointsDelta(e.target.value)}
                  className="mt-1 block h-9 w-28 rounded-md border border-control-border bg-surface px-2.5 text-sm text-foreground"
                />
              </label>
              <label className="min-w-44 flex-1 text-xs font-semibold text-foreground-secondary">
                {t("note")}
                <input
                  type="text"
                  value={pointsNote}
                  onChange={(e) => setPointsNote(e.target.value)}
                  className="mt-1 block h-9 w-full rounded-md border border-control-border bg-surface px-2.5 text-sm text-foreground"
                />
              </label>
              <button
                type="submit"
                disabled={adjustingPoints}
                className="h-9 rounded-md border border-control-border bg-surface px-3 text-xs font-semibold text-primary hover:bg-surface-muted disabled:opacity-50"
              >
                {adjustingPoints ? t("loading") : t("adjustPoints")}
              </button>
            </form>
          ) : null}
          {points.data?.entries.length ? (
            <DataTable
              columns={[t("time"), t("status"), t("loyaltyPoints"), t("note")]}
              rows={points.data.entries.slice(0, 15).map((entry) => [
                formatDateTime(entry.createdAt),
                <Badge key="type" tone={entry.points >= 0 ? "emerald" : "amber"}>{entry.type}</Badge>,
                <span key="pts" className="font-mono font-bold tabular-nums">
                  {entry.points > 0 ? `+${entry.points}` : entry.points}
                </span>,
                entry.note ?? "—",
              ])}
            />
          ) : (
            <p className="text-xs text-foreground-secondary">{t("empty")}</p>
          )}
        </Section>
      </div>
    </dialog>
  );
}
