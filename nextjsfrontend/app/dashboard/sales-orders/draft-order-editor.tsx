"use client";

import { type FormEvent, useId, useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { PageAction, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ApiError, type SalesOrderDetail, type UpdateDraftItemsInput } from "@/lib/api";
import { estimateDraftTotals } from "@/lib/draft-totals";
import { OrderItemsEditor, orderSecondaryButton } from "./order-items-editor";
import { emptyOrderLine, type OrderLine, priceOrderLines } from "./order-line-data";
import { OrderPriceSummary } from "./order-price-summary";
import { useOrderProducts } from "./use-order-products";

export function DraftOrderEditor({ order, canRemove, isSaving, onSave, onCancel, onReload }: {
  order: SalesOrderDetail;
  canRemove: boolean;
  isSaving: boolean;
  onSave: (input: UpdateDraftItemsInput) => Promise<void>;
  onCancel: () => void;
  onReload: () => void;
}) {
  const { t } = usePreferences();
  const headingId = useId();
  const [lines, setLines] = useState<OrderLine[]>(() => order.items.length
    ? order.items.map((item) => ({ key: item.id, productId: item.productId, quantity: String(item.quantity), savedItem: item }))
    : [emptyOrderLine]);
  const [error, setError] = useState<ApiError | string>("");
  const { products, remember, error: productsError } = useOrderProducts({
    storeId: order.storeId,
    branchId: order.branchId,
    productIds: lines.filter((line) => !line.savedItem).map((line) => line.productId),
  });
  const pricedLines = priceOrderLines(lines, products);
  const totals = estimateDraftTotals(order, pricedLines.reduce((sum, line) => sum + line.cents, 0) / 100);
  const draftChanged = error instanceof ApiError && error.code === "DRAFT_ORDER_CHANGED";
  const canSave = !draftChanged && pricedLines.every((line) => line.valid);

  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave || isSaving) return;
    setError("");
    try {
      await onSave({
        updatedAt: order.updatedAt,
        items: pricedLines.map(({ line, quantity }) => ({ id: line.savedItem?.id, productId: line.productId, quantity })),
      });
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    }
  }

  return (
    <Section title={t("editDraft")}>
      <form aria-labelledby={headingId} onSubmit={saveDraft}>
        <fieldset disabled={isSaving} className="min-w-0 space-y-4">
          <OrderItemsEditor lines={pricedLines} storeId={order.storeId} branchId={order.branchId} onPick={remember} onChange={setLines} canRemoveSaved={canRemove} focusFirst headingId={headingId} />
          <OrderPriceSummary {...totals} taxRate={order.taxRate ?? 0} taxInclusive={order.taxInclusive} />
          <RequestErrorNotice error={productsError} />
          <RequestErrorNotice error={error} message={draftChanged ? t("draftChanged") : undefined} />
          <div className="flex flex-wrap gap-2">
            {draftChanged ? (
              <PageAction onClick={onReload}>{t("reloadDraft")}</PageAction>
            ) : (
              <PageAction type="submit" disabled={!canSave || isSaving}>{t(isSaving ? "loading" : "saveDraft")}</PageAction>
            )}
            <button type="button" onClick={onCancel} className={orderSecondaryButton}>{t("cancel")}</button>
          </div>
        </fieldset>
      </form>
    </Section>
  );
}
