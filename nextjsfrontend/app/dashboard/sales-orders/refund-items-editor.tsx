"use client";

import { useRef, useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { DataTable, PageAction, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError, type SalesOrderDetail, type SalesRefundQuantity } from "@/lib/api";
import { createClientReference } from "@/lib/client-reference";
import { formatCurrency } from "@/lib/dashboard-data";
import { orderFieldClass, orderSecondaryButton } from "./order-items-editor";

export function RefundItemsEditor({
  order,
  onSaved,
  onReload,
  onCancel,
  onBusyChange,
}: {
  order: SalesOrderDetail;
  onSaved: (order: SalesOrderDetail & { issuedGiftCardCode?: string }) => void;
  onReload: () => void;
  onCancel: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [refundToGiftCard, setRefundToGiftCard] = useState(false);
  const [giftCardCode, setGiftCardCode] = useState("");
  const [pending, setPending] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const attempt = useRef<{ id: string; items: SalesRefundQuantity[] } | null>(null);
  const lines = order.items.map((item) => ({ ...item, available: item.quantity - item.refundedQuantity }));
  const items = lines.flatMap(({ id, available }) => {
    const quantity = Number(quantities[id] ?? 0);
    return quantity > 0 && Number.isInteger(quantity) && quantity <= available
      ? [{ salesOrderItemId: id, quantity }]
      : [];
  });
  const quantityChanged = error instanceof ApiError && error.code === "REFUND_QUANTITY_UNAVAILABLE";
  const estimateInCents = lines.reduce((total, line) => {
    const selected = items.find((item) => item.salesOrderItemId === line.id);
    if (!selected) return total;
    const cents = Math.round(Number(line.lineTotal) * 100);
    const previous = Math.round((cents * line.refundedQuantity) / line.quantity);
    const next = Math.round((cents * (line.refundedQuantity + selected.quantity)) / line.quantity);
    return total + next - previous;
  }, 0);

  async function refund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth || pending || !items.length || quantityChanged) return;
    setError(null);
    setPending(true);
    onBusyChange(true);
    try {
      const request = attempt.current ?? { id: createClientReference(), items };
      attempt.current = request;
      const updated = await api.refundSalesOrder(auth.accessToken, order.id, request.id, request.items, {
        refundToGiftCard,
        giftCardCode: giftCardCode.trim() || undefined,
      });
      attempt.current = null;
      onSaved(updated);
    } catch (failure) {
      const beforeRetry =
        unconfirmed && failure instanceof ApiError && [401, 403, 429].includes(failure.status);
      const uncertain =
        Boolean(attempt.current) && (!(failure instanceof ApiError) || failure.status >= 500 || beforeRetry);
      if (!uncertain) attempt.current = null;
      setUnconfirmed(uncertain);
      setError(failure instanceof Error ? failure : new Error(t("requestFailed")));
    } finally {
      setPending(false);
      onBusyChange(false);
    }
  }

  return (
    <Section title={t("refundSelectedItems")}>
      <form onSubmit={refund} aria-label={t("refundSelectedItems")} aria-busy={pending} className="space-y-4">
        <fieldset disabled={pending || unconfirmed || quantityChanged} className="min-w-0">
          <DataTable
            stackOnMobile
            columns={[
              t("product"),
              t("refundSoldQuantity"),
              t("refundReturnedQuantity"),
              t("refundAvailableQuantity"),
              t("refundQuantity"),
            ]}
            rows={lines.map((line) => [
              <div key="item">
                <strong>{line.product?.name ?? line.productId}</strong>
                <p className="text-xs text-foreground-secondary">{formatCurrency(line.unitPrice)}</p>
              </div>,
              line.quantity,
              line.refundedQuantity,
              line.available,
              line.available > 0 ? (
                <input
                  key="quantity"
                  type="number"
                  min="0"
                  max={line.available}
                  step="1"
                  aria-label={`${t("refundQuantity")} ${line.product?.name ?? line.productId} ${formatCurrency(line.unitPrice)}`}
                  placeholder="0"
                  value={quantities[line.id] ?? ""}
                  onChange={(event) =>
                    setQuantities((current) => ({ ...current, [line.id]: event.target.value }))
                  }
                  className={`${orderFieldClass} mt-0 min-w-20`}
                />
              ) : (
                "—"
              ),
            ])}
          />
        </fieldset>
        <dl className="flex flex-wrap justify-between gap-2 rounded-md border border-ui-border bg-surface-muted p-3 text-sm font-bold">
          <dt>{t("estimatedRefundAmount")}</dt>
          <dd>{formatCurrency(estimateInCents / 100)}</dd>
        </dl>
        <div className="space-y-2 rounded-md border border-ui-border bg-surface-muted/40 p-3 text-sm">
          <label className="inline-flex items-center gap-2 font-semibold text-foreground">
            <input
              type="checkbox"
              checked={refundToGiftCard}
              onChange={(e) => setRefundToGiftCard(e.target.checked)}
              disabled={pending}
            />
            {t("refundToGiftCard")}
          </label>
          {refundToGiftCard ? (
            <input
              type="text"
              value={giftCardCode}
              onChange={(e) => setGiftCardCode(e.target.value)}
              placeholder={t("refundGiftCardCodePlaceholder")}
              maxLength={40}
              disabled={pending}
              className={`${orderFieldClass} mt-1 uppercase`}
            />
          ) : null}
        </div>
        <RequestErrorNotice
          error={error}
          message={
            unconfirmed ? t("refundRetrySame") : quantityChanged ? t("refundQuantityUnavailable") : undefined
          }
        />
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={orderSecondaryButton} onClick={onCancel} disabled={pending}>
            {t("cancel")}
          </button>
          {quantityChanged ? (
            <PageAction onClick={onReload}>{t("refundReloadOrder")}</PageAction>
          ) : (
            <PageAction type="submit" disabled={pending || !items.length}>
              {t(pending ? "loading" : unconfirmed ? "retry" : "recordRefund")}
            </PageAction>
          )}
        </div>
      </form>
    </Section>
  );
}
