"use client";

import { useCallback, useState, type ReactNode } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { PaginationBar } from "@/components/dashboard-ui";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { api, type ForecastReport } from "@/lib/api";
import { canManage } from "@/lib/roles";
import { useApiResource } from "@/lib/use-api-resource";

const panel =
  "min-w-0 rounded-xl border border-ui-border bg-surface p-4 sm:p-5";
const hint = "text-sm text-foreground-secondary";
const action =
  "rounded-lg border border-ui-border bg-surface px-4 py-2 text-sm font-semibold";

function Grid({
  title,
  headers,
  rows,
}: {
  title: string;
  headers: string[];
  rows: ReactNode[][];
}) {
  const { t } = usePreferences();
  return (
    <section className={panel}>
      <h2 className="mb-3 font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className={hint}>{t("biEmpty")}</p>
      ) : (
        <div
          className="overflow-x-auto"
          tabIndex={0}
          role="region"
          aria-label={title}
        >
          <table
            className="w-full text-right text-sm tabular-nums"
            aria-label={title}
          >
            <thead>
              <tr>
                {headers.map((h) => (
                  <th
                    key={h}
                    className="px-2 py-2 text-xs text-foreground-secondary first:text-left"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i} className="border-t border-ui-border">
                  {row.map((cell, j) => (
                    <td
                      key={headers[j]}
                      className="px-2 py-3 first:text-left first:font-medium"
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Overview({ report }: { report: ForecastReport }) {
  const { t, language } = usePreferences();
  const { currency } = useStoreContext();
  const { sales, margins, audit } = report;
  const number = new Intl.NumberFormat(language === "th" ? "th-TH" : "en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const money = (amount: string | null) =>
    amount === null ? t("biUnknown") : number.format(Number(amount));
  const metrics = [
    [t("biNet"), margins.branch.net],
    [t("biCost"), margins.branch.cogs],
    [t("biExpenses"), margins.branch.expenses],
    [t("biProfit"), margins.branch.profit],
  ] as const;
  const groups = {
    CHAMPION: t("biChampion"),
    ACTIVE: t("biActive"),
    AT_RISK: t("biRisk"),
    DORMANT: t("biDormant"),
  };
  return (
    <>
      <section className="rounded-xl bg-slate-900 p-5 text-white sm:p-6">
        <h2 className="font-semibold">
          {t("biSales")} · {currency}
        </h2>
        {sales ? (
          <dl className="mt-5 grid gap-4 sm:grid-cols-3">
            {(
              [
                ["biWeek", sales.days7],
                ["biMonth", sales.days30],
                ["biQuarter", sales.days90],
              ] as const
            ).map(([key, value]) => (
              <div key={key} className="border-l-2 border-teal-400 pl-4">
                <dt className="text-sm text-slate-300">{t(key)}</dt>
                <dd className="break-all text-2xl font-semibold tabular-nums">
                  {money(value)}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="mt-3 text-amber-200">{t("biWait")}</p>
        )}
        <p className="mt-4 text-sm text-slate-300">
          {t("biHistory")} · {t("biPeriod")} {report.start} · {t("biDays")}{" "}
          {audit.activeDays}/56
        </p>
      </section>
      <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {metrics.map(([label, value]) => (
          <div className={panel} key={label}>
            <dt className={hint}>{label}</dt>
            <dd className="mt-2 text-xl font-semibold break-words tabular-nums">
              {money(value)}
            </dd>
          </div>
        ))}
      </dl>
      <Grid
        title={t("biStock")}
        headers={[
          t("biSku"),
          t("biQuantity"),
          t("biUnits"),
          t("biBuy"),
          t("biTied"),
        ]}
        rows={report.items.map((item) => [
          item.sku,
          item.quantity,
          item.forecast.projected?.days7 ?? "—",
          item.reorder?.suggested ?? "—",
          money(item.age.tiedCost),
        ])}
      />
      <div className="grid gap-4 xl:grid-cols-2">
        <Grid
          title={t("biProduct")}
          headers={[t("biSku"), t("biNet"), t("biProfit")]}
          rows={margins.products.map((row) => [
            row.sku ?? "—",
            money(row.net),
            money(row.profit),
          ])}
        />
        <Grid
          title={t("biCategory")}
          headers={[t("biGroup"), t("biNet"), t("biProfit")]}
          rows={margins.categories.map((row) => [
            row.name ?? t("biOther"),
            money(row.net),
            money(row.profit),
          ])}
        />
        <Grid
          title={t("biPeople")}
          headers={[t("biGroup"), t("biCount"), t("biRevenue")]}
          rows={report.storeSegments.map((row) => [
            groups[row.segment],
            row.customers,
            money(row.retained),
          ])}
        />
        <section className={panel}>
          <h2 className="mb-3 font-semibold">{t("biAlerts")}</h2>
          {report.anomalies.length === 0 && (
            <p className={hint}>{t("biNone")}</p>
          )}
          {report.anomalies.map((signal) => (
            <div key={signal.day} className="border-t border-ui-border py-3">
              <strong>
                {signal.day} · {signal.kind === "SPIKE" ? "+" : ""}
                {signal.changePct}%
              </strong>
              <p className={hint}>
                {t("biActual")} {money(signal.actual)} · {t("biBase")}{" "}
                {money(signal.baseline)} · {t("biSample")} {signal.samples}
              </p>
              {signal.noOrders && <p>{t("biMissing")}</p>}
            </div>
          ))}
        </section>
      </div>
    </>
  );
}

function Report({ storeId, branchId }: { storeId: string; branchId: string }) {
  const { t } = usePreferences();
  const [page, setPage] = useState(1);
  const load = useCallback(
    (token: string) =>
      api.forecast(token, { storeId, branchId, limit: 8, page }),
    [storeId, branchId, page],
  );
  const { data, error, isLoading, reload } = useApiResource(load);
  if (error)
    return (
      <button className={action} onClick={reload}>
        {t("biRetry")}
      </button>
    );
  if (!data || isLoading) return <p role="status">{t("finLoading")}</p>;
  return (
    <>
      <Overview report={data} />
      <PaginationBar
        ariaLabel={t("biTitle")}
        page={page}
        hasPrevious={page > 1}
        hasNext={data.hasNext || data.margins.hasNext}
        onPrevious={() => setPage(page - 1)}
        onNext={() => setPage(page + 1)}
      />
    </>
  );
}

function BranchReport({ storeId }: { storeId: string }) {
  const { t } = usePreferences();
  const { defaultBranchId } = useStoreContext();
  const [selected, setSelected] = useState("");
  const { data, error, reload } = useApiResource(api.branches);
  if (error)
    return (
      <button className={action} onClick={reload}>
        {t("biRetry")}
      </button>
    );
  if (!data) return <p role="status">{t("finLoading")}</p>;
  const branches = data.filter((b) => b.storeId === storeId && !b.archivedAt);
  const branchId =
    branches.find((b) => b.id === (selected || defaultBranchId))?.id ??
    branches[0]?.id;
  if (!branchId) return <p>{t("biEmpty")}</p>;
  return (
    <div className="min-w-0 space-y-4">
      <label className="flex flex-wrap items-center gap-3 text-sm font-semibold">
        {t("branch")}
        <select
          className={action + " max-w-full"}
          value={branchId}
          onChange={(e) => setSelected(e.target.value)}
        >
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      <Report storeId={storeId} branchId={branchId} key={branchId} />
    </div>
  );
}

export default function ExecutivePage() {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const { activeStoreId } = useStoreContext();
  return (
    <DashboardShell title={t("biTitle")} description={t("biIntro")}>
      {!canManage(auth?.user.role) ? (
        <p>{t("finForbidden")}</p>
      ) : activeStoreId ? (
        <BranchReport key={activeStoreId} storeId={activeStoreId} />
      ) : (
        <p>{t("finStore")}</p>
      )}
    </DashboardShell>
  );
}
