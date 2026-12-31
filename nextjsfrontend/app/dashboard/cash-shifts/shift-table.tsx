import { usePathname, useRouter } from "next/navigation";
import { Badge, DataTable, PaginationBar, Section } from "@/components/dashboard-ui";
import { TableSkeleton } from "@/components/skeleton";
import { ResourceState } from "@/components/resource-state";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { formatCurrency, formatDateTime } from "@/lib/dashboard-data";
import { canManage } from "@/lib/roles";
import type { ShiftActions } from "./use-shift-actions";
import type { ShiftList } from "./use-shift-list";

export function ShiftTable({ list, actions }: { list: ShiftList; actions: ShiftActions["table"] }) {
  const { needsReview, page, setPage, shifts, hasNext, hasPrevious, isLoading, error, reload } = list;
  const { loadZReport, startMovement, startClosing, startReview } = actions;
  const { auth } = useAuth();
  const { t } = usePreferences();
  const router = useRouter();
  const pathname = usePathname();
  const canReview = canManage(auth?.user.role);
  return (
    <Section title={t("cashShifts")}>
      <label className="mb-4 flex min-h-11 items-center gap-2 text-sm font-semibold text-foreground-secondary">
        <input
          type="checkbox"
          checked={needsReview}
          onChange={(event) =>
            router.replace(event.target.checked ? `${pathname}?review=1` : pathname, { scroll: false })
          }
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
              <span key="float" className="whitespace-nowrap tabular-nums">
                {formatCurrency(shift.openingFloat)}
              </span>,
              <span key="expected" className="whitespace-nowrap tabular-nums">
                {shift.expectedCash !== null ? formatCurrency(shift.expectedCash) : "-"}
              </span>,
              <span key="counted" className="whitespace-nowrap tabular-nums">
                {shift.countedCash !== null ? formatCurrency(shift.countedCash) : "-"}
              </span>,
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
                    onClick={() => startMovement(shift.id)}
                    className="h-8 rounded-md border border-ui-border bg-surface px-2.5 text-xs font-semibold text-foreground-secondary hover:bg-surface-muted"
                  >
                    {t("safeDrop")}
                  </button>
                  <button
                    type="button"
                    onClick={() => startClosing(shift.id, String(shift.openingFloat))}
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
                      onClick={() => startReview(shift.id)}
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
  );
}
