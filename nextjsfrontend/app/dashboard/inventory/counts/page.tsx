"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { DataTable, PageAction, Section } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { api, type StockCount, type StockCountDetail } from "@/lib/api";
import { formatDateTime } from "@/lib/dashboard-data";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import { StockCountPanel } from "./stock-count-panel";
import { StockCountStarter } from "./stock-count-starter";
import {
  countField,
  countSecondaryButton,
  countStatuses,
  StockCountStatus,
  useStockCountResourceLabels,
} from "./stock-count-ui";

const pageSize = 20;

export default function StockCountsPage() {
  const { t } = usePreferences();
  const [starting, setStarting] = useState(false);
  const [selected, setSelected] = useState<{ id: string; initial?: StockCountDetail } | null>(null);
  const [revision, setRevision] = useState(0);

  return (
    <DashboardShell
      title={t("stockCounts")}
      description={t("stockCountsDescription")}
      action={
        <>
          <Link href="/dashboard/inventory" className={countSecondaryButton}>
            {t("inventory")}
          </Link>
          {!starting ? (
            <PageAction
              onClick={() => {
                setStarting(true);
                setSelected(null);
              }}
            >
              {t("stockCountNew")}
            </PageAction>
          ) : null}
        </>
      }
    >
      <div className="space-y-6">
        {starting ? (
          <StockCountStarter
            close={() => setStarting(false)}
            onOpened={(count) => {
              clearResourceCache("/stock-counts");
              setRevision((current) => current + 1);
              setStarting(false);
              setSelected({ id: count.id, initial: count });
            }}
          />
        ) : null}
        {selected ? (
          <StockCountPanel
            key={selected.id}
            id={selected.id}
            initial={selected.initial}
            close={() => setSelected(null)}
            onChanged={() => setRevision((current) => current + 1)}
          />
        ) : null}
        <StockCountQueue
          revision={revision}
          select={(id) => {
            setStarting(false);
            setSelected({ id });
          }}
        />
      </div>
    </DashboardShell>
  );
}

function StockCountQueue({ revision, select }: { revision: number; select: (id: string) => void }) {
  const { t } = usePreferences();
  const labels = useStockCountResourceLabels();
  const [status, setStatus] = useState<StockCount["status"] | "">("");
  const [page, setPage] = useState(0);
  const load = useCallback(
    (token: string) =>
      api.stockCounts(token, { status: status || undefined, offset: page * pageSize, limit: pageSize + 1 }),
    [status, page],
  );
  const counts = useApiResource(load, revision);

  return (
    <Section title={t("stockCountQueue")}>
      <label className="mb-4 block max-w-xs text-sm font-semibold">
        {t("status")}
        <select
          className={countField}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value as StockCount["status"] | "");
            setPage(0);
          }}
        >
          <option value="">{t("stockCountAll")}</option>
          {Object.entries(countStatuses).map(([value, { key }]) => (
            <option key={value} value={value}>
              {t(key)}
            </option>
          ))}
        </select>
      </label>
      <ResourceState
        skeleton={<TableSkeleton columns={6} stackOnMobile />}
        {...labels}
        isLoading={counts.isLoading}
        error={counts.error}
        isEmpty={!counts.data?.length}
        onRetry={counts.reload}
      >
        <DataTable
          stackOnMobile
          columns={[
            t("stockCountReference"),
            t("branch"),
            t("products"),
            t("time"),
            t("status"),
            t("actions"),
          ]}
          rows={(counts.data ?? []).slice(0, pageSize).map((count) => [
            <code key="reference" title={count.id}>
              {count.id.slice(0, 8)}
            </code>,
            count.branch.name,
            count._count.items,
            formatDateTime(count.createdAt),
            <StockCountStatus key="status" status={count.status} />,
            <button
              type="button"
              key="details"
              aria-label={`${t("stockCountDetails")} ${count.id.slice(0, 8)}`}
              className={countSecondaryButton}
              onClick={() => select(count.id)}
            >
              {t("stockCountDetails")}
            </button>,
          ])}
        />
      </ResourceState>
      {page > 0 || (counts.data?.length ?? 0) > pageSize ? (
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className={countSecondaryButton}
            onClick={() => setPage((current) => current - 1)}
            disabled={page === 0 || counts.isLoading}
          >
            {t("previousPage")}
          </button>
          <button
            type="button"
            className={countSecondaryButton}
            onClick={() => setPage((current) => current + 1)}
            disabled={(counts.data?.length ?? 0) <= pageSize || counts.isLoading}
          >
            {t("nextPage")}
          </button>
        </div>
      ) : null}
    </Section>
  );
}
