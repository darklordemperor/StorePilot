"use client";

import { Download, Printer } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useCallback, useState } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { Badge, DataTable, Field, PageAction, PaginationBar, Section } from "@/components/dashboard-ui";
import { TableSkeleton } from "@/components/skeleton";
import { ResourceState } from "@/components/resource-state";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { useLiveEvents } from "@/components/live-events-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { api, ApiError } from "@/lib/api";
import type { Branch, CashShift, CashShiftZReport } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency, formatDateTime } from "@/lib/dashboard-data";
import { selectedShiftBranch } from "./shift-branch";
import { canManage } from "@/lib/roles";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";

type CashShiftsPayload = {
  shifts: CashShift[];
  branches: Branch[];
};

const PAGE_SIZE = 20;

export default function CashShiftsPage() {
  return (
    <Suspense>
      <CashShifts />
    </Suspense>
  );
}

function CashShifts() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const { activeStoreId, defaultBranchId } = useStoreContext();
  const { revisions } = useLiveEvents();
  const router = useRouter();
  const pathname = usePathname();
  // In the address, because the alert links to it.
  const needsReview = useSearchParams().get("review") === "1";
  const canReview = canManage(auth?.user.role);
  const scopeKey = `${activeStoreId || "all"}${needsReview ? ":review" : ""}`;
  const [pageState, setPageState] = useState({ scope: scopeKey, value: 1 });
  const page = pageState.scope === scopeKey ? pageState.value : 1;
  const setPage = (next: number) => setPageState({ scope: scopeKey, value: Math.max(1, next) });

  const loadShifts = useCallback(
    async (token: string): Promise<CashShiftsPayload> => {
      const [shifts, branches] = await Promise.all([
        api.cashShifts(token, {
          storeId: activeStoreId || undefined,
          needsReview,
          offset: (page - 1) * PAGE_SIZE,
          limit: PAGE_SIZE + 1,
        }),
        api.branches(token),
      ]);
      return {
        shifts,
        branches: activeStoreId ? branches.filter((branch) => branch.storeId === activeStoreId) : branches,
      };
    },
    [activeStoreId, needsReview, page],
  );

  const { data, error, isLoading, reload } = useApiResource(
    loadShifts,
    `dashboard:cash-shifts:${scopeKey}:p${page}:${revisions.CASH_SHIFT_CLOSED}:${revisions.CASH_SHIFT_REVIEWED}:${revisions.SALE_COMPLETED}`,
  );
  const rawShifts = data?.shifts ?? [];
  const shifts = rawShifts.slice(0, PAGE_SIZE);
  const hasNext = !isLoading && rawShifts.length > PAGE_SIZE;
  const hasPrevious = !isLoading && page > 1;
  const activeBranches = (data?.branches ?? []).filter((branch) => !branch.archivedAt);

  const [branchId, setBranchId] = useState(defaultBranchId ?? "");
  const [openingFloat, setOpeningFloat] = useState("1000");
  const [openNote, setOpenNote] = useState("");
  const [closingShiftId, setClosingShiftId] = useState<string | null>(null);
  const [countedCash, setCountedCash] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const [movementShiftId, setMovementShiftId] = useState<string | null>(null);
  const [movementType, setMovementType] = useState<"CASH_IN" | "CASH_OUT" | "SAFE_DROP">("SAFE_DROP");
  const [movementAmount, setMovementAmount] = useState("");
  const [movementReason, setMovementReason] = useState("");
  const [reviewedShiftId, setReviewedShiftId] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [zReport, setZReport] = useState<CashShiftZReport | null>(null);
  const [actionError, setActionError] = useState<ApiError | string>("");
  const [successKey, setSuccessKey] = useState<"shiftOpenedSuccess" | "shiftClosedSuccess" | "shiftReviewedSuccess" | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const selectedBranchId = selectedShiftBranch(activeBranches, branchId);

  async function handleOpenShift(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || !selectedBranchId || isSubmitting) return;
    setActionError("");
    setSuccessKey(null);
    setIsSubmitting(true);
    try {
      await api.openCashShift(auth.accessToken, {
        branchId: selectedBranchId,
        openingFloat: Math.max(0, Number(openingFloat) || 0),
        note: openNote.trim() || undefined,
      });
      setOpenNote("");
      setSuccessKey("shiftOpenedSuccess");
      clearResourceCache();
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCloseShift(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || !closingShiftId || isSubmitting) return;
    setActionError("");
    setSuccessKey(null);
    setIsSubmitting(true);
    try {
      await api.closeCashShift(auth.accessToken, closingShiftId, {
        countedCash: Math.max(0, Number(countedCash) || 0),
        note: closeNote.trim() || undefined,
      });
      setClosingShiftId(null);
      setCountedCash("");
      setCloseNote("");
      setSuccessKey("shiftClosedSuccess");
      clearResourceCache();
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || !reviewedShiftId || isSubmitting) return;
    setActionError("");
    setSuccessKey(null);
    setIsSubmitting(true);
    try {
      await api.reviewCashShift(auth.accessToken, reviewedShiftId, reviewNote.trim() || undefined);
      setReviewedShiftId(null);
      setReviewNote("");
      setSuccessKey("shiftReviewedSuccess");
      clearResourceCache("/cash-shifts", "/statistics", "/activity");
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleAddMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || !movementShiftId || isSubmitting) return;
    setActionError("");
    setIsSubmitting(true);
    try {
      await api.addCashShiftMovement(auth.accessToken, movementShiftId, {
        type: movementType,
        amount: Math.max(0.01, Number(movementAmount) || 0),
        reason: movementReason.trim() || undefined,
      });
      setMovementShiftId(null);
      setMovementAmount("");
      setMovementReason("");
      clearResourceCache();
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function loadZReport(shiftId: string) {
    if (!auth?.accessToken) return;
    setActionError("");
    try {
      setZReport(await api.cashShiftZReport(auth.accessToken, shiftId));
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    }
  }

  function exportShiftsCsv() {
    downloadCsv("storepilot-cash-shifts.csv", [
      [t("branch"), t("status"), t("openingFloat"), t("expectedCash"), t("countedCash"), t("cashVariance"), "Opened At", "Closed At"],
      ...shifts.map((shift) => [
        shift.branch.name,
        shift.status,
        shift.openingFloat,
        shift.expectedCash ?? "",
        shift.countedCash ?? "",
        shift.variance ?? "",
        shift.openedAt,
        shift.closedAt ?? "",
      ]),
    ]);
  }

  return (
    <DashboardShell
      title={t("cashShifts")}
      description={t("cashShiftsDescription")}
      action={
        <PageAction onClick={exportShiftsCsv} disabled={!shifts.length}>
          <Download size={16} aria-hidden="true" /> {t("exportCsv")}
        </PageAction>
      }
    >
      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <Section title={t("cashShifts")}>
          <label className="mb-4 flex min-h-11 items-center gap-2 text-sm font-semibold text-foreground-secondary">
            <input
              type="checkbox"
              checked={needsReview}
              onChange={(event) => router.replace(event.target.checked ? `${pathname}?review=1` : pathname, { scroll: false })}
              className="h-4 w-4 rounded border-control-border"
            />
            {t("shiftsToReviewOnly")}
          </label>
          <ResourceState
            skeleton={<TableSkeleton columns={7} />}
            isLoading={isLoading}
            error={error}
            isEmpty={!shifts.length}
            emptyTitle={t(needsReview ? "noShiftsToReview" : "noCashShifts")}
            emptyDescription={t(needsReview ? "noShiftsToReviewDescription" : "noCashShiftsDescription")}
            forbiddenTitle={t("forbidden")}
            forbiddenDescription={t("forbiddenDescription")}
            errorTitle={t("requestFailed")}
            retryLabel={t("retry")}
            onRetry={reload}
          >
            <DataTable
              columns={[
                t("branch"),
                t("status"),
                t("openingFloat"),
                t("expectedCash"),
                t("countedCash"),
                t("cashVariance"),
                t("actions"),
              ]}
              rows={shifts.map((shift) => {
                const varianceNum = shift.variance !== null ? Number(shift.variance) : null;
                return [
                  <div key="branch">
                    <div className="font-semibold text-foreground">{shift.branch.name}</div>
                    <div className="text-xs text-foreground-secondary">{formatDateTime(shift.openedAt)}</div>
                  </div>,
                  <Badge key="status" tone={shift.status === "OPEN" ? "blue" : "emerald"}>
                    {t(shift.status === "OPEN" ? "shiftStatusOpen" : "shiftStatusClosed")}
                  </Badge>,
                  <span key="float" className="whitespace-nowrap tabular-nums">{formatCurrency(shift.openingFloat)}</span>,
                  <span key="expected" className="whitespace-nowrap tabular-nums">{shift.expectedCash !== null ? formatCurrency(shift.expectedCash) : "-"}</span>,
                  <span key="counted" className="whitespace-nowrap tabular-nums">{shift.countedCash !== null ? formatCurrency(shift.countedCash) : "-"}</span>,
                  varianceNum !== null ? (
                    <div key="var">
                      <Badge tone={varianceNum === 0 ? "emerald" : varianceNum > 0 ? "blue" : "rose"}>
                        {formatCurrency(varianceNum)}
                      </Badge>
                      {shift.reviewedAt ? (
                        <p className="mt-1 text-xs text-foreground-secondary">
                          {t("shiftReviewed")}
                          {shift.reviewedBy ? ` · ${shift.reviewedBy.name || shift.reviewedBy.email}` : ""}
                          {shift.reviewNote ? `: ${shift.reviewNote}` : ""}
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    "-"
                  ),
                  shift.status === "OPEN" ? (
                    <div key="action" className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setMovementShiftId(shift.id);
                          setActionError("");
                        }}
                        className="h-8 rounded-md border border-ui-border bg-surface px-2.5 text-xs font-semibold text-foreground-secondary hover:bg-surface-muted"
                      >
                        {t("safeDrop")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setClosingShiftId(shift.id);
                          setCountedCash(String(shift.openingFloat));
                          setActionError("");
                        }}
                        className="h-8 rounded-md border border-ui-border bg-surface px-2.5 text-xs font-semibold text-primary hover:bg-selected/40"
                      >
                        {t("closeShift")}
                      </button>
                    </div>
                  ) : (
                    <div key="closed-actions" className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => loadZReport(shift.id)}
                        className="h-8 rounded-md border border-ui-border bg-surface px-2.5 text-xs font-semibold text-primary hover:bg-selected/40"
                      >
                        {t("zReport")}
                      </button>
                      {canReview && varianceNum && !shift.reviewedAt ? (
                        <button
                          type="button"
                          onClick={() => {
                            setReviewedShiftId(shift.id);
                            setReviewNote("");
                            setActionError("");
                            setSuccessKey(null);
                          }}
                          className="h-8 rounded-md border border-ui-border bg-surface px-2.5 text-xs font-semibold text-foreground-secondary hover:bg-surface-muted"
                        >
                          {t("reviewShift")}
                        </button>
                      ) : null}
                    </div>
                  ),
                ];
              })}
            />
          </ResourceState>
          <PaginationBar
            page={page}
            hasPrevious={hasPrevious}
            hasNext={hasNext}
            onPrevious={() => setPage(page - 1)}
            onNext={() => setPage(page + 1)}
            ariaLabel={t("cashShifts")}
          />
        </Section>

        <div className="space-y-6">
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
              <Field
                label={t("note")}
                value={openNote}
                onChange={(event) => setOpenNote(event.target.value)}
              />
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

          {reviewedShiftId ? (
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
          ) : null}

          {movementShiftId ? (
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
                <Field
                  label={t("note")}
                  value={movementReason}
                  onChange={(event) => setMovementReason(event.target.value)}
                />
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
          ) : null}

          {zReport ? (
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
                <div className="flex justify-between"><span>{t("salesOrders")}</span><span className="font-semibold">{zReport.orderCount}</span></div>
                <div className="flex justify-between"><span>{t("orderSubtotal")}</span><span>{formatCurrency(zReport.grossSales)}</span></div>
                <div className="flex justify-between"><span>{t("orderDiscount")}</span><span>{formatCurrency(zReport.totalDiscounts)}</span></div>
                <div className="flex justify-between"><span>{t("orderTaxAmount")}</span><span>{formatCurrency(zReport.totalTax)}</span></div>
                <div className="flex justify-between"><span>{t("returns")}</span><span>{formatCurrency(zReport.totalRefunds)}</span></div>
                <div className="flex justify-between border-t border-ui-border pt-2 font-bold text-sm"><span>{t("total")}</span><span>{formatCurrency(zReport.netSales)}</span></div>
                <div className="border-t border-ui-border pt-2 space-y-1">
                  <div className="flex justify-between"><span>{t("paymentCash")}</span><span>{formatCurrency(zReport.paymentBreakdown.CASH)}</span></div>
                  <div className="flex justify-between"><span>{t("paymentCard")}</span><span>{formatCurrency(zReport.paymentBreakdown.CARD)}</span></div>
                  <div className="flex justify-between"><span>{t("paymentQr")}</span><span>{formatCurrency(zReport.paymentBreakdown.QR)}</span></div>
                  <div className="flex justify-between"><span>{t("paymentTransfer")}</span><span>{formatCurrency(zReport.paymentBreakdown.TRANSFER)}</span></div>
                  <div className="flex justify-between"><span>{t("paymentGiftCard")}</span><span>{formatCurrency(zReport.paymentBreakdown.GIFT_CARD)}</span></div>
                </div>
              </div>
            </Section>
          ) : null}

          {closingShiftId ? (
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
                <Field
                  label={t("note")}
                  value={closeNote}
                  onChange={(event) => setCloseNote(event.target.value)}
                />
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
          ) : null}
        </div>
      </div>
    </DashboardShell>
  );
}
