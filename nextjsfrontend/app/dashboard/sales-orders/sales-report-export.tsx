"use client";

import { ValidatedInput } from "@/components/validated-fields";
import { validReportDates } from "@/lib/field-values";
import { Download } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { PageAction } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError, type SalesOrderReportQuery } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { formatIsoDateTimeInTimeZone, formatYmdInTimeZone } from "@/lib/dashboard-data";
import { salesOrderStatusLabels } from "@/lib/i18n";
import { orderFieldClass, orderSecondaryButton } from "./order-items-editor";

export function SalesReportExport({ filters, pendingSearch }: {
  filters: Pick<SalesOrderReportQuery, "search" | "branchId" | "status">;
  pendingSearch: boolean;
}) {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const { activeStoreId, timezone } = useStoreContext();
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [dates, setDates] = useState(() => {
    const today = formatYmdInTimeZone(Date.now(), timezone);
    return { startDate: `${today.slice(0, 7)}-01`, endDate: today };
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | string>("");
  const [result, setResult] = useState<"salesReportDownloaded" | "noSalesReportRows" | null>(null);
  const invalidRange = !validReportDates(dates.startDate, dates.endDate);

  async function exportReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || busy || pendingSearch || invalidRange) return;
    setError("");
    setResult(null);
    setBusy(true);
    try {
      const rows = await api.salesOrderReport(auth.accessToken, {
        ...filters,
        ...dates,
        storeId: activeStoreId || undefined,
      });
      if (!rows.length) {
        setResult("noSalesReportRows");
        return;
      }
      downloadCsv(`storepilot-sales-${dates.startDate}-to-${dates.endDate}.csv`, [
        [t("order"), `${t("reportOrderTime")} (${timezone})`, t("branch"), t("customer"), t("status"), t("orderSubtotal"), t("orderDiscount"), t("orderTaxAmount"), t("total"), t("refundAmount")],
        ...rows.map((row) => [row.orderNumber, formatIsoDateTimeInTimeZone(row.createdAt, timezone), row.branchName, row.customerName, t(salesOrderStatusLabels[row.status]), row.subtotal, row.discountAmount, row.taxAmount, row.totalAmount, row.refundAmount]),
      ]);
      setResult("salesReportDownloaded");
    } catch (failure) {
      setError(failure instanceof ApiError ? failure : t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function exportStreamReport() {
    if (!auth?.accessToken || busy || pendingSearch || invalidRange) return;
    setError("");
    setResult(null);
    setBusy(true);
    try {
      const blob = await api.salesOrderReportStream(auth.accessToken, {
        ...filters,
        ...dates,
        storeId: activeStoreId || undefined,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `storepilot-sales-stream-${dates.startDate}-to-${dates.endDate}.csv`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setResult("salesReportDownloaded");
    } catch (failure) {
      setError(failure instanceof ApiError ? failure : t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-4">
      <button type="button" aria-expanded={open} aria-controls={formId} onClick={() => setOpen((value) => !value)} className={orderSecondaryButton}>
        <Download size={16} aria-hidden="true" /> {t("salesReport")}
      </button>
      <form id={formId} hidden={!open} aria-label={t("salesReport")} onSubmit={exportReport} className="mt-3 rounded-lg border border-ui-border bg-surface-muted p-4 text-sm">
        <p className="text-foreground-secondary">
          {t("salesReportDescription")} ({timezone})
        </p>
        <fieldset disabled={busy} className="my-3 grid min-w-0 gap-3 sm:grid-cols-2">
          <label className="block min-w-0 font-semibold text-foreground-secondary">
            {t("reportStartDate")}
            <ValidatedInput kind="date" value={dates.startDate} onChange={(event) => { setDates({ ...dates, startDate: event.target.value }); setResult(null); }} className={orderFieldClass} />
          </label>
          <label className="block min-w-0 font-semibold text-foreground-secondary">
            {t("reportEndDate")}
            <ValidatedInput kind="date" value={dates.endDate} onChange={(event) => { setDates({ ...dates, endDate: event.target.value }); setResult(null); }} className={orderFieldClass} />
          </label>
        </fieldset>
        {invalidRange ? <p role="alert" className="mb-3 text-danger">{t("reportInvalidDates")}</p> : null}
        <RequestErrorNotice error={error} className="mb-3 text-sm text-danger" />
        {result ? <p role="status" className="mb-3 text-foreground-secondary">{t(result)}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          <PageAction type="submit" disabled={busy || pendingSearch || invalidRange || !dates.startDate || !dates.endDate}>{t(busy ? "loading" : "export")}</PageAction>
          <button
            type="button"
            disabled={busy || pendingSearch || invalidRange || !dates.startDate || !dates.endDate}
            onClick={() => void exportStreamReport()}
            className={`${orderSecondaryButton} disabled:opacity-50`}
          >
            <Download size={15} aria-hidden="true" /> {t("streamCsv")}
          </button>
        </div>
      </form>
    </div>
  );
}
