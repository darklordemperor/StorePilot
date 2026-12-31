import { Printer } from "lucide-react";
import { Field, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { usePreferences } from "@/components/app-preferences-provider";
import { formatCurrency } from "@/lib/dashboard-data";
import type { ShiftActions } from "./use-shift-actions";

export function OpenShiftForm({
  setBranchId,
  openingFloat,
  setOpeningFloat,
  openNote,
  setOpenNote,
  actionError,
  successKey,
  isSubmitting,
  selectedBranchId,
  activeBranches,
  handleOpenShift,
}: ShiftActions["open"]) {
  const { t } = usePreferences();
  return (
    <Section title={t("openShift")}>
      <form onSubmit={handleOpenShift} className="space-y-4">
        <label className="block text-sm font-semibold text-foreground-secondary">
          {t("branch")}
          <select
            required
            value={selectedBranchId}
            onChange={(event) => setBranchId(event.target.value)}
            className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field"
          >
            {activeBranches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </label>
        <Field
          label={t("openingFloat")}
          type="number"
          step="0.01"
          min="0"
          required
          value={openingFloat}
          onChange={(event) => setOpeningFloat(event.target.value)}
        />
        <Field label={t("note")} value={openNote} onChange={(event) => setOpenNote(event.target.value)} />
        <RequestErrorNotice error={actionError} />
        {successKey ? (
          <p role="status" className="rounded-md bg-success-surface px-3 py-2 text-sm font-medium text-success">
            {t(successKey)}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={isSubmitting || !selectedBranchId}
          className="ui-primary-depth h-10 w-full rounded-md bg-primary px-3 text-sm font-bold text-primary-foreground enabled:hover:bg-primary-hover disabled:opacity-50"
        >
          {t(isSubmitting ? "loading" : "openShift")}
        </button>
      </form>
    </Section>
  );
}

export function ReviewShiftForm({
  reviewedShiftId,
  setReviewedShiftId,
  reviewNote,
  setReviewNote,
  isSubmitting,
  handleReview,
}: ShiftActions["review"]) {
  const { t } = usePreferences();
  if (!reviewedShiftId) return null;
  return (
    <Section title={t("reviewShift")}>
      <form onSubmit={handleReview} className="space-y-4">
        <p className="text-sm text-foreground-secondary">{t("reviewShiftDescription")}</p>
        <Field
          label={t("note")}
          maxLength={300}
          value={reviewNote}
          onChange={(event) => setReviewNote(event.target.value)}
        />
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={isSubmitting}
            className="ui-primary-depth h-10 flex-1 rounded-md bg-primary px-3 text-sm font-bold text-primary-foreground enabled:hover:bg-primary-hover disabled:opacity-50"
          >
            {t(isSubmitting ? "loading" : "saveChanges")}
          </button>
          <button
            type="button"
            onClick={() => setReviewedShiftId(null)}
            className="h-10 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-foreground-secondary"
          >
            {t("cancel")}
          </button>
        </div>
      </form>
    </Section>
  );
}

export function MovementShiftForm({
  movementShiftId,
  setMovementShiftId,
  movementType,
  setMovementType,
  movementAmount,
  setMovementAmount,
  movementReason,
  setMovementReason,
  isSubmitting,
  handleAddMovement,
}: ShiftActions["movement"]) {
  const { t } = usePreferences();
  if (!movementShiftId) return null;
  return (
    <Section title={t("cashDrawerMovement")}>
      <form onSubmit={handleAddMovement} className="space-y-4">
        <label className="block text-sm font-semibold text-foreground-secondary">
          {t("status")}
          <select
            value={movementType}
            onChange={(event) => setMovementType(event.target.value as "CASH_IN" | "CASH_OUT" | "SAFE_DROP")}
            className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field"
          >
            <option value="SAFE_DROP">{t("safeDrop")}</option>
            <option value="CASH_IN">{t("cashIn")}</option>
            <option value="CASH_OUT">{t("cashOut")}</option>
          </select>
        </label>
        <Field
          label={t("value")}
          type="number"
          step="0.01"
          min="0.01"
          required
          value={movementAmount}
          onChange={(event) => setMovementAmount(event.target.value)}
        />
        <Field label={t("note")} value={movementReason} onChange={(event) => setMovementReason(event.target.value)} />
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={isSubmitting}
            className="ui-primary-depth h-10 flex-1 rounded-md bg-primary px-3 text-sm font-bold text-primary-foreground"
          >
            {t("saveChanges")}
          </button>
          <button
            type="button"
            onClick={() => setMovementShiftId(null)}
            className="h-10 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-foreground-secondary"
          >
            {t("cancel")}
          </button>
        </div>
      </form>
    </Section>
  );
}

export function ReportPanel({ zReport }: ShiftActions["report"]) {
  const { t } = usePreferences();
  if (!zReport) return null;
  return (
    <Section
      title={`${t("zReport")} · ${zReport.shift.branch.name}`}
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
      <div className="space-y-2 text-xs tabular-nums">
        <div className="flex justify-between">
          <span>{t("salesOrders")}</span>
          <span className="font-semibold">{zReport.orderCount}</span>
        </div>
        <div className="flex justify-between">
          <span>{t("orderSubtotal")}</span>
          <span>{formatCurrency(zReport.grossSales)}</span>
        </div>
        <div className="flex justify-between">
          <span>{t("orderDiscount")}</span>
          <span>{formatCurrency(zReport.totalDiscounts)}</span>
        </div>
        <div className="flex justify-between">
          <span>{t("orderTaxAmount")}</span>
          <span>{formatCurrency(zReport.totalTax)}</span>
        </div>
        <div className="flex justify-between">
          <span>{t("returns")}</span>
          <span>{formatCurrency(zReport.totalRefunds)}</span>
        </div>
        <div className="flex justify-between border-t border-ui-border pt-2 font-bold text-sm">
          <span>{t("total")}</span>
          <span>{formatCurrency(zReport.netSales)}</span>
        </div>
        <div className="border-t border-ui-border pt-2 space-y-1">
          <div className="flex justify-between">
            <span>{t("paymentCash")}</span>
            <span>{formatCurrency(zReport.paymentBreakdown.CASH)}</span>
          </div>
          <div className="flex justify-between">
            <span>{t("paymentCard")}</span>
            <span>{formatCurrency(zReport.paymentBreakdown.CARD)}</span>
          </div>
          <div className="flex justify-between">
            <span>{t("paymentQr")}</span>
            <span>{formatCurrency(zReport.paymentBreakdown.QR)}</span>
          </div>
          <div className="flex justify-between">
            <span>{t("paymentTransfer")}</span>
            <span>{formatCurrency(zReport.paymentBreakdown.TRANSFER)}</span>
          </div>
          <div className="flex justify-between">
            <span>{t("paymentGiftCard")}</span>
            <span>{formatCurrency(zReport.paymentBreakdown.GIFT_CARD)}</span>
          </div>
        </div>
      </div>
    </Section>
  );
}

export function CloseShiftForm({
  closingShiftId,
  setClosingShiftId,
  countedCash,
  setCountedCash,
  closeNote,
  setCloseNote,
  isSubmitting,
  handleCloseShift,
}: ShiftActions["close"]) {
  const { t } = usePreferences();
  if (!closingShiftId) return null;
  return (
    <Section title={t("closeShift")}>
      <form onSubmit={handleCloseShift} className="space-y-4">
        <Field
          label={t("countedCash")}
          type="number"
          step="0.01"
          min="0"
          required
          value={countedCash}
          onChange={(event) => setCountedCash(event.target.value)}
        />
        <Field label={t("note")} value={closeNote} onChange={(event) => setCloseNote(event.target.value)} />
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={isSubmitting}
            className="ui-primary-depth h-10 flex-1 rounded-md bg-primary px-3 text-sm font-bold text-primary-foreground enabled:hover:bg-primary-hover disabled:opacity-50"
          >
            {t(isSubmitting ? "loading" : "closeShift")}
          </button>
          <button
            type="button"
            onClick={() => setClosingShiftId(null)}
            className="h-10 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-foreground-secondary"
          >
            {t("cancel")}
          </button>
        </div>
      </form>
    </Section>
  );
}
