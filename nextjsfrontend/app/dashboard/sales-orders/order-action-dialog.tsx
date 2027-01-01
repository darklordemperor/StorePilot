"use client";

import { useEffect, useId, useRef, useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ApiError, type SalesOrder } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import { orderSecondaryButton } from "./order-items-editor";
import type { OrderAction } from "./order-queue";

export type OrderConfirmation = { order: SalesOrder; action: Exclude<OrderAction, "COMPLETED"> };

export function OrderActionDialog({ confirmation: { order, action }, onConfirm, onClose }: {
  confirmation: OrderConfirmation;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ApiError | string>("");
  const refund = action === "REFUNDED";
  const shownAmount = refund ? Number(order.totalAmount) - Number(order.refundedAmount ?? 0) : order.totalAmount;

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    cancelButton.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, []);

  async function confirm() {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await onConfirm();
      dialog.current?.close();
    } catch (failure) {
      setError(failure instanceof ApiError ? failure : t("requestFailed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} role="alertdialog" aria-labelledby={titleId} aria-describedby={descriptionId} onClose={onClose} onCancel={(event) => { if (saving) event.preventDefault(); }} className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-lg border border-ui-border bg-surface p-5 text-foreground shadow-ui-feature backdrop:bg-black/50 sm:p-6">
      <h2 id={titleId} className="text-lg font-bold">{t(refund ? "confirmRefundTitle" : "confirmDeleteTitle")}</h2>
      <dl className="my-4 grid grid-cols-2 gap-3 rounded-md bg-surface-muted p-3 text-sm">
        <div className="min-w-0"><dt className="text-foreground-secondary">{t("order")}</dt><dd className="wrap-anywhere font-semibold">{order.orderNumber}</dd></div>
        <div className="min-w-0"><dt className="text-foreground-secondary">{t(refund ? "refundAmount" : "total")}</dt><dd className="wrap-anywhere font-semibold tabular-nums">{formatCurrency(shownAmount)}</dd></div>
      </dl>
      <p id={descriptionId} className="text-sm leading-6 text-foreground-secondary">
        {t(refund ? "confirmRefundDescription" : order.status === "COMPLETED" ? "confirmDeleteCompleted" : "confirmDeleteDescription")}
      </p>
      <RequestErrorNotice
        error={error}
        message={refund && error instanceof ApiError && error.status === 503 ? t("refundUnavailable") : undefined}
        className="mt-3 text-sm text-danger"
      />
      <div className="mt-5 flex flex-wrap justify-end gap-2" aria-busy={saving}>
        <button ref={cancelButton} type="button" aria-disabled={saving} onClick={() => { if (!saving) dialog.current?.close(); }} className={`${orderSecondaryButton} aria-disabled:opacity-50`}>
          {t("cancel")}
        </button>
        <button type="button" aria-disabled={saving} onClick={confirm} className="min-h-11 rounded-md border border-danger/40 bg-danger-surface px-3 text-sm font-bold text-danger shadow-ui-control hover:border-danger aria-disabled:opacity-50">
          {t(saving ? "loading" : error ? "retry" : refund ? "recordRefund" : "confirmDeleteTitle")}
        </button>
      </div>
    </dialog>
  );
}
