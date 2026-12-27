"use client";

import { Download } from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import { ListSkeleton, TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { DashboardShell } from "@/components/dashboard-shell";
import { Badge, DataTable, ErrorState, PageAction, Section } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { api, type ActivityCategory, type ActivityEvent, type ActivityQuery } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency } from "@/lib/dashboard-data";
import { roleLabels, type TranslationKey } from "@/lib/i18n";
import { canAdminUsers } from "@/lib/roles";
import { useApiResource } from "@/lib/use-api-resource";

const pageSize = 20;
const fieldClass =
  "mt-1 h-11 w-full min-w-0 rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field";

const categoryLabels: Record<ActivityCategory, TranslationKey> = {
  SALES: "activitySales",
  REFUNDS: "activityRefunds",
  TRANSFERS: "activityTransfers",
  ADJUSTMENTS: "activityAdjustments",
  PURCHASES: "activityPurchases",
  COUNTS: "activityCounts",
  CATALOG: "activityCatalog",
  ROLES: "activityRoles",
  SHIFTS: "activityShifts",
};

const actions = {
  SALE_CREATED: ["activitySaleCreated", "slate"],
  SALE_COMPLETED: ["activitySaleCompleted", "emerald"],
  SALE_EDITED: ["activitySaleEdited", "slate"],
  SALE_CANCELLED: ["activitySaleCancelled", "amber"],
  SALE_DELETED: ["activitySaleDeleted", "rose"],
  REFUND_ISSUED: ["activityRefundIssued", "rose"],
  TRANSFER_REQUESTED: ["activityTransferRequested", "blue"],
  TRANSFER_APPROVED: ["activityTransferApproved", "blue"],
  TRANSFER_RECEIVED: ["activityTransferReceived", "emerald"],
  TRANSFER_CANCELLED: ["activityTransferCancelled", "amber"],
  STOCK_ADJUSTED: ["activityStockAdjusted", "amber"],
  USER_ROLE_CHANGED: ["activityUserRoleChanged", "blue"],
  USER_BANNED: ["activityUserBanned", "rose"],
  USER_UNBANNED: ["activityUserUnbanned", "emerald"],
  USER_DELETED: ["activityUserDeleted", "rose"],
  PURCHASE_ORDERED: ["activityPurchaseOrdered", "blue"],
  PURCHASE_RECEIVED: ["activityPurchaseReceived", "emerald"],
  PURCHASE_CANCELLED: ["activityPurchaseCancelled", "amber"],
  STOCK_COUNT_RECONCILED: ["activityStockCountReconciled", "emerald"],
  STOCK_COUNT_RECOUNT_REQUESTED: ["activityStockCountRecountRequested", "amber"],
  PRODUCT_ARCHIVED: ["activityProductArchived", "slate"],
  BRANCH_ARCHIVED: ["activityBranchArchived", "slate"],
  SUPPLIER_ARCHIVED: ["activitySupplierArchived", "slate"],
  PRODUCT_RESTORED: ["activityProductRestored", "emerald"],
  BRANCH_RESTORED: ["activityBranchRestored", "emerald"],
  SUPPLIER_RESTORED: ["activitySupplierRestored", "emerald"],
  CASH_SHIFT_OPENED: ["activityCashShiftOpened", "blue"],
  CASH_SHIFT_CLOSED: ["activityCashShiftClosed", "emerald"],
  CASH_SHIFT_MOVEMENT_RECORDED: ["activityCashShiftMovement", "amber"],
  CASH_SHIFT_REVIEWED: ["activityCashShiftReviewed", "emerald"],
  PROMO_CODE_CREATED: ["activityPromoCreated", "blue"],
  PROMO_CODE_UPDATED: ["activityPromoUpdated", "slate"],
  PROMO_CODE_DELETED: ["activityPromoDeleted", "rose"],
  LOYALTY_POINTS_ADJUSTED: ["activityLoyaltyPointsAdjusted", "amber"],
  EXPENSE_CREATED: ["activityExpenseCreated", "amber"],
  EXPENSE_UPDATED: ["activityExpenseUpdated", "slate"],
  EXPENSE_DELETED: ["activityExpenseDeleted", "rose"],
} as const satisfies Record<ActivityEvent["action"], readonly [TranslationKey, string]>;

function ActivityRow({ event }: { event: ActivityEvent }) {
  const { t, language } = usePreferences();
  const { timezone } = useStoreContext();
  const [actionLabel, tone] = actions[event.action];
  const time = new Intl.DateTimeFormat(language === "th" ? "th-TH" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: timezone,
  }).format(new Date(event.createdAt));
  const adjustmentNotes = {
    "Opening balance": t("activityOpeningBalance"),
    "Balance adjustment": t("activityBalanceUpdated"),
    "Balance removed": t("activityBalanceRemoved"),
  } as Record<string, string>;
  const branch = [event.branchName, event.destinationName].filter(Boolean).join(" → ");

  return (
    <li className="relative grid min-w-0 gap-2 border-b border-ui-border/80 py-4 last:border-b-0 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-5">
      <time dateTime={event.createdAt} className="text-sm tabular-nums text-foreground-secondary">
        {time}
      </time>
      <div className="min-w-0 border-l-2 border-ui-border pl-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Badge tone={tone}>{t(actionLabel)}</Badge>
          <span className="min-w-0 wrap-anywhere text-sm font-bold text-foreground">{event.subjectLabel}</span>
        </div>
        <p className="mt-2 wrap-anywhere text-sm text-foreground-secondary">
          {t("activityBy")}{" "}
          <span className="font-semibold text-foreground">{event.actorName || event.actorId || t("activityUnknownActor")}</span>
          {branch && <> · {branch}</>}
        </p>
        {event.amount !== null || event.quantity !== null || (event.previousRole && event.newRole) ? (
          <p className="mt-1 wrap-anywhere text-sm font-semibold text-foreground">
            {event.amount !== null && formatCurrency(event.amount)}
            {event.quantity !== null && <>{t("activityNewBalance")} {event.quantity.toLocaleString(language)}</>}
            {event.previousRole && event.newRole && (
              <>{t(roleLabels[event.previousRole])} → {t(roleLabels[event.newRole])}</>
            )}
          </p>
        ) : null}
        {event.note && <p className="mt-1 wrap-anywhere whitespace-pre-wrap text-sm text-foreground-secondary">{Object.hasOwn(adjustmentNotes, event.note) ? adjustmentNotes[event.note] : event.note}</p>}
        {event.action === "REFUND_ISSUED" && (
          <p className="mt-1 wrap-anywhere text-xs text-foreground-secondary">{event.subjectId}</p>
        )}
      </div>
    </li>
  );
}

function Timeline() {
  const { t } = usePreferences();
  const { timezone } = useStoreContext();
  const [fields, setFields] = useState<ActivityQuery>({});
  const [applied, setApplied] = useState<ActivityQuery>({ page: 1, limit: pageSize });
  const invalid = Boolean(fields.startDate && fields.endDate && fields.startDate > fields.endDate);
  const modified =
    fields.search?.trim() !== applied.search?.trim() ||
    fields.startDate !== applied.startDate ||
    fields.endDate !== applied.endDate ||
    fields.category !== applied.category;
  const filtersSet = Boolean(fields.search || fields.startDate || fields.endDate || fields.category ||
    applied.search || applied.startDate || applied.endDate || applied.category);
  const load = useCallback((token: string) => api.activity(token, applied), [applied]);
  const { data, error, isLoading, reload } = useApiResource(load);
  const page = applied.page ?? 1;

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invalid && modified) setApplied({ ...fields, page: 1, limit: pageSize });
  }

  function clear() {
    setFields({});
    setApplied({ page: 1, limit: pageSize });
  }

  return (
    <div className="space-y-6">
      <Section title={t("activityFilters")}>
        <form aria-label={t("activityFilters")} onSubmit={apply} className="space-y-3">
          <div className="grid items-end gap-3 sm:grid-cols-2 2xl:grid-cols-[minmax(13rem,2fr)_repeat(3,minmax(0,1fr))]">
            <label className="min-w-0 text-sm font-semibold">
              {t("activitySearch")}
              <input
                type="search"
                className={fieldClass}
                placeholder={t("activitySearchHint")}
                maxLength={200}
                value={fields.search ?? ""}
                onChange={(event) => setFields({ ...fields, search: event.target.value.trim() ? event.target.value : undefined })}
              />
            </label>
            <label className="min-w-0 text-sm font-semibold">
              {t("activityCategory")}
              <select
                className={fieldClass}
                value={fields.category ?? ""}
                onChange={(event) => setFields({ ...fields, category: (event.target.value || undefined) as ActivityCategory | undefined })}
              >
                <option value="">{t("activityAll")}</option>
                {Object.entries(categoryLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
              </select>
            </label>
            <label className="min-w-0 text-sm font-semibold">
              {t("reportStartDate")}
              <input type="date" className={fieldClass} value={fields.startDate ?? ""} onChange={(event) => setFields({ ...fields, startDate: event.target.value || undefined })} />
            </label>
            <label className="min-w-0 text-sm font-semibold">
              {t("reportEndDate")}
              <input type="date" className={fieldClass} value={fields.endDate ?? ""} onChange={(event) => setFields({ ...fields, endDate: event.target.value || undefined })} />
            </label>
          </div>
          {invalid && <p role="alert" className="text-sm text-danger">{t("reportInvalidDates")}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <PageAction type="submit" disabled={invalid || !modified}>{t("activityApply")}</PageAction>
            {filtersSet && <button type="button" className="min-h-11 px-2 text-sm font-semibold text-primary" onClick={clear}>{t("clearFilters")}</button>}
            <p className="text-sm text-foreground-secondary">
              {t("branchReportBangkok")} ({timezone})
            </p>
          </div>
        </form>
      </Section>

      <Section
        title={t("activityTimeline")}
        aside={
          data?.events.length ? (
            <button
              type="button"
              onClick={() =>
                downloadCsv("storepilot-activity.csv", [
                  ["Timestamp", "Action", "Subject", "Actor", "Branch", "Amount", "Quantity", "Note"],
                  ...data.events.map((ev) => [
                    ev.createdAt,
                    ev.action,
                    ev.subjectLabel,
                    ev.actorName ?? ev.actorId ?? "",
                    ev.branchName ?? "",
                    ev.amount ?? "",
                    ev.quantity ?? "",
                    ev.note ?? "",
                  ]),
                ])
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-ui-border bg-surface px-2.5 text-xs font-semibold text-primary hover:bg-surface-muted"
            >
              <Download size={14} /> {t("exportCsv")}
            </button>
          ) : null
        }
      >
        <div aria-busy={isLoading}>
          <ResourceState
            skeleton={<ListSkeleton rows={6} />}
            isLoading={isLoading}
            error={error}
            isEmpty={!data?.events.length}
            emptyTitle={t("activityNoResults")}
            emptyDescription={t("activityNoResultsHint")}
            forbiddenTitle={t("forbidden")}
            forbiddenDescription={t("activityOwnerOnly")}
            errorTitle={t("requestFailed")}
            retryLabel={t("retry")}
            onRetry={reload}
          >
            <ol aria-label={t("activityTimeline")}>
              {data?.events.map((event) => <ActivityRow key={event.id} event={event} />)}
            </ol>
          </ResourceState>
        </div>
        {(page > 1 || data?.hasMore) && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-ui-border pt-4 text-sm">
            <span aria-live="polite">{t("pageLabel")} {page}</span>
            <div className="flex gap-2">
              <PageAction disabled={page <= 1 || isLoading} onClick={() => setApplied({ ...applied, page: page - 1 })}>{t("previousPage")}</PageAction>
              <PageAction disabled={!data?.hasMore || isLoading} onClick={() => setApplied({ ...applied, page: page + 1 })}>{t("nextPage")}</PageAction>
            </div>
          </div>
        )}
      </Section>

      <ApiErrorDiagnostics />
    </div>
  );
}

function ApiErrorDiagnostics() {
  const { t, language } = usePreferences();
  const { timezone } = useStoreContext();
  const [errorIdInput, setErrorIdInput] = useState("");
  const [appliedErrorId, setAppliedErrorId] = useState("");
  const loadErrors = useCallback(
    (token: string) => api.apiErrors(token, { errorId: appliedErrorId || undefined, limit: 20 }),
    [appliedErrorId],
  );
  const { data, error, isLoading, reload } = useApiResource(loadErrors);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAppliedErrorId(errorIdInput.trim());
  }

  return (
    <Section title={t("errorDiagnostics")}>
      <form onSubmit={search} className="mb-4 flex flex-wrap items-end gap-3">
        <label className="min-w-[16rem] flex-1 text-sm font-semibold">
          {t("errorIdLookup")}
          <input
            type="search"
            className={fieldClass}
            placeholder={t("errorIdPlaceholder")}
            value={errorIdInput}
            onChange={(event) => setErrorIdInput(event.target.value)}
          />
        </label>
        <PageAction type="submit" disabled={isLoading}>
          {t("searchErrors")}
        </PageAction>
      </form>
      <ResourceState
        skeleton={<TableSkeleton columns={5} stackOnMobile />}
        isLoading={isLoading}
        error={error}
        isEmpty={!data?.entries.length}
        emptyTitle={t("noErrorEntries")}
        emptyDescription={t("noErrorEntriesHint")}
        forbiddenTitle={t("forbidden")}
        forbiddenDescription={t("activityOwnerOnly")}
        errorTitle={t("requestFailed")}
        retryLabel={t("retry")}
        onRetry={reload}
      >
        <DataTable
          stackOnMobile
          columns={[t("errorReference"), t("status"), t("errorCode"), t("errorRoute"), t("time")]}
          rows={(data?.entries ?? []).map((entry) => [
            <code key="id" className="text-xs break-all">{entry.id}</code>,
            <Badge key="status" tone={entry.statusCode >= 500 ? "rose" : "amber"}>{entry.statusCode}</Badge>,
            entry.code,
            <span key="route" className="text-xs">{entry.method} {entry.route ?? "—"}</span>,
            <time key="time" dateTime={entry.timestamp} className="text-xs tabular-nums">
              {new Intl.DateTimeFormat(language === "th" ? "th-TH" : "en-GB", {
                dateStyle: "short",
                timeStyle: "medium",
                timeZone: timezone,
              }).format(new Date(entry.timestamp))}
            </time>,
          ])}
        />
      </ResourceState>
    </Section>
  );
}

export default function ActivityPage() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  return (
    <DashboardShell title={t("activityHistory")} description={t("activityDescription")}>
      {auth && (canAdminUsers(auth.user.role)
        ? <Timeline />
        : <ErrorState title={t("forbidden")} description={t("activityOwnerOnly")} actionLabel={t("retry")} />)}
    </DashboardShell>
  );
}
