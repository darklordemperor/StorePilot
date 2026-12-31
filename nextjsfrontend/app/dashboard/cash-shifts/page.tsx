"use client";

import { StoreWorkspaceLoading } from "@/components/store-workspace-loading";
import { Download } from "lucide-react";
import { Suspense } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { PageAction } from "@/components/dashboard-ui";
import { usePreferences } from "@/components/app-preferences-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { downloadCsv } from "@/lib/csv";

import { useShiftList } from "./use-shift-list";
import { useShiftActions } from "./use-shift-actions";
import { ShiftTable } from "./shift-table";
import { OpenShiftForm, ReviewShiftForm, MovementShiftForm, ReportPanel, CloseShiftForm } from "./shift-forms";

export default function CashShiftsPage() {
  const { activeStoreId, loadingStores } = useStoreContext();
  if (loadingStores) return <StoreWorkspaceLoading title="cashShifts" description="cashShiftsDescription" />;
  return (
    <Suspense>
      <CashShifts key={activeStoreId} />
    </Suspense>
  );
}

function CashShifts() {
  const { t } = usePreferences();
  const list = useShiftList();
  const { shifts } = list;
  const actions = useShiftActions(list.activeBranches, list.reload);

  function exportShiftsCsv() {
    downloadCsv("storepilot-cash-shifts.csv", [
      [
        t("branch"),
        t("status"),
        t("openingFloat"),
        t("expectedCash"),
        t("countedCash"),
        t("cashVariance"),
        t("shiftOpenedAt"),
        t("shiftClosedAt"),
      ],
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
        <ShiftTable list={list} actions={actions.table} />
        <div className="space-y-6">
          <OpenShiftForm {...actions.open} />
          <ReviewShiftForm {...actions.review} />
          <MovementShiftForm {...actions.movement} />
          <ReportPanel {...actions.report} />
          <CloseShiftForm {...actions.close} />
        </div>
      </div>
    </DashboardShell>
  );
}
