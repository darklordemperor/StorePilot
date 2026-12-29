"use client";

import { useCallback, useState, type FormEvent } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { PaginationBar } from "@/components/dashboard-ui";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { api } from "@/lib/api";
import {
  backtest,
  demand,
  exposure,
  exceptions,
  planningRows,
  type Line,
  type Scenario,
} from "@/lib/supply-insights";
import { downloadCsv } from "@/lib/csv";
import { canManage } from "@/lib/roles";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";

const control =
  "block w-full min-w-0 rounded-md border border-ui-border bg-surface px-3 py-2 text-sm";
const button =
  "rounded-lg border border-ui-border px-4 py-2 text-sm font-semibold disabled:opacity-50";
const panel = "rounded-xl border border-ui-border bg-surface p-4";
const hint = "text-sm text-foreground-secondary";

function Item({ line, scenario }: { line: Line; scenario: Scenario }) {
  const { t } = usePreferences();
  const { supplier, kpi, policy, issue } = line;
  const { timezone } = useStoreContext();
  const arrival = line.flow?.eta ?? (supplier ? line.projectedArrival : null);
  const stress = exposure(line, scenario);
  const sample = line.comparison?.folds ? line.comparison : null;
  const metrics = [
    [t("scHistoryTest"), t(backtest(sample))],
    [t("scWeeks"), sample?.folds ?? 0],
    [t("scDynamicLost"), sample?.dynamicShort],
    [t("scFixedLost"), sample?.fixedShort],
    [t("scOutQty"), line.flow?.outbound ?? 0],
    [t("scInQty"), line.flow?.inbound ?? 0],
    [t("scLateQty"), line.flow?.late ?? 0],
    [t("scWait"), stress.days],
    [t("scGap"), stress.gap],
    [t("scBase"), demand(kpi, scenario.horizon)],
    [t("scAdjusted"), demand(kpi, scenario.horizon, scenario.change)],
    [t("scBalance"), kpi.ledgerBalance],
    [t("scCover"), kpi.daysCover],
    [t("scTurn"), kpi.turnover],
    ["DIO", kpi.dio],
    [t("scOut"), kpi.stockoutPct],
    [t("scHold"), kpi.carryingCost],
    [t("scExcess"), kpi.overstock],
    [t("scBuffer"), policy.buffer],
    [t("scFixed"), policy.fixed],
    [t("scRule"), line.trigger],
    [t("scDue"), line.flow?.ordered ?? 0],
    [t("scDaysLead"), policy.leadDays],
    [
      t("scTerms"),
      supplier && supplier.minimumOrderUnits + " / " + supplier.packSize,
    ],
    [t("scSamples"), supplier?.samples],
    ["OTIF (%)", supplier?.otifPct],
    ["P95", supplier?.p95Days],
    [t("scFloor"), line.transfer.floor],
    [t("scUnit"), line.unitCost],
    ["EOQ", line.purchase.eoq],
    [
      t("scArrival"),
      arrival
        ? new Date(arrival).toLocaleDateString("sv-SE", { timeZone: timezone })
        : null,
    ],
  ] as const;
  return (
    <details
      id={"sku-" + line.productId}
      className="min-w-0 scroll-mt-56 border-t border-ui-border py-3"
    >
      <summary className="cursor-pointer text-sm">
        <span className="inline-grid w-[92%] grid-cols-2 items-center gap-3 align-middle md:grid-cols-5">
          <strong className="break-all">
            {line.sku}
            {line.abc || kpi.xyz
              ? ` · ${line.abc ?? "–"}${kpi.xyz ?? "–"}`
              : ""}
          </strong>
          <span>{supplier?.name ?? "—"}</span>
          <span>
            {t("biQuantity")} {line.quantity}
          </span>
          <span>
            {t("scMove")} {issue === "BUDGET" ? 0 : line.transfer.quantity} ·{" "}
            {t("scBuy")} {issue === "BUDGET" ? 0 : line.purchase.quantity}
          </span>
          <strong>{issue === "BUDGET" ? "—" : line.estimatedCost}</strong>
        </span>
        {issue && (
          <span className="mt-1 block font-medium">
            {t(
              issue === "BUDGET"
                ? "scSkip"
                : issue === "LEDGER_MISMATCH"
                  ? "scDrift"
                  : "scCheck",
            )}
          </span>
        )}
        {line.atRisk && <span className="block">{t("scRisk")}</span>}
      </summary>
      <div className="mt-3 rounded-lg bg-surface-muted p-4">
        {policy.mode !== "DYNAMIC" && (
          <p className="mb-3 text-sm">{t("scMissing")}</p>
        )}
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {metrics.map(([name, value]) => (
            <div key={name}>
              <dt className={hint}>{name}</dt>
              <dd className="font-semibold">{value ?? "—"}</dd>
            </div>
          ))}
        </dl>
      </div>
    </details>
  );
}

function Quote({ params }: { params: string }) {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const { currency } = useStoreContext();
  const [page, setPage] = useState(1);
  const [scenario, setScenario] = useState<Scenario>({
    horizon: 14,
    change: 0,
    delay: 0,
  });
  const [review, setReview] = useState<{ quote: string; id: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<"scDone" | "scRetry" | null>(null);
  const query = params + "&page=" + page + "&limit=10";
  const load = useCallback(
    (token: string) => api.supplyPlan(token, query),
    [query],
  );
  const { data, error, reload, isLoading } = useApiResource(load);
  async function confirm() {
    if (!auth || !review || busy || data?.quote !== review.quote) return;
    setBusy(true);
    try {
      await api.confirmSupply(auth.accessToken, query, review.quote, review.id);
      clearResourceCache(
        "/purchase-orders",
        "/stock-transfers",
        "/statistics",
        "/supply",
      );
      setMessage("scDone");
    } catch {
      setMessage("scRetry");
    } finally {
      setBusy(false);
      setReview(null);
      reload();
    }
  }
  function move(next: number) {
    setPage(next);
    setReview(null);
    setMessage(null);
  }
  if (error)
    return (
      <button className={button} onClick={reload}>
        {t("biRetry")}
      </button>
    );
  if (!data || isLoading) return <p role="status">{t("finLoading")}</p>;
  const queue = exceptions(data.items, scenario);
  const actionable = data.orders.length + data.transfers.length > 0;
  return (
    <div className="space-y-4">
      {message && (
        <p role="status" className={panel}>
          {t(message)}
        </p>
      )}
      <section className="grid gap-4 rounded-xl bg-slate-900 p-5 text-white sm:grid-cols-3">
        {[
          [t("scPreview"), currency + " " + data.total],
          [t("scOrders"), data.orders.length],
          [t("scMove"), data.transfers.reduce((s, v) => s + v.quantity, 0)],
        ].map(([l, v]) => (
          <div key={l}>
            <span className="text-sm text-slate-300">{l}</span>
            <p className="text-2xl font-semibold tabular-nums">{v}</p>
          </div>
        ))}
      </section>
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className={hint}>{t("scScenario")}</p>
          <button
            className={button}
            disabled={busy || !data.items.length}
            onClick={() =>
              downloadCsv(
                "supply-" + data.branchId + "-" + page + ".csv",
                planningRows(data, scenario, page, currency),
              )
            }
          >
            {t("scExportPlan")}
          </button>
        </div>
        <div className="mt-2 grid gap-3 text-sm sm:grid-cols-3">
          <label>
            {t("scHorizon")}
            <select
              className={control}
              value={scenario.horizon}
              onChange={(e) =>
                setScenario({ ...scenario, horizon: Number(e.target.value) })
              }
            >
              {[7, 14, 30].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label>
            {t("scChange")}
            <select
              className={control}
              value={scenario.change}
              onChange={(e) =>
                setScenario({ ...scenario, change: Number(e.target.value) })
              }
            >
              {[-50, 0, 25, 50].map((n) => (
                <option value={n} key={n}>
                  {n > 0 ? "+" : ""}
                  {n}%
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("scDelay")}
            <select
              className={control}
              value={scenario.delay}
              onChange={(e) =>
                setScenario({ ...scenario, delay: Number(e.target.value) })
              }
            >
              {[0, 3, 7].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        </div>
      </section>
      <section className={panel}>
        <h2 className="mb-2 font-semibold">
          {t("scQueue")} · {queue.length}
        </h2>
        {queue.length === 0 && <p className={hint}>{t("scClear")}</p>}
        {queue.map(({ id, sku, label }) => (
          <button
            type="button"
            key={id}
            className="block w-full break-words border-t border-ui-border py-2 text-left text-sm underline"
            onClick={() => {
              const target = document.getElementById("sku-" + id);
              if (target instanceof HTMLDetailsElement) {
                target.open = true;
                target.querySelector("summary")?.focus({ preventScroll: true });
                target.scrollIntoView();
              }
            }}
          >
            {sku} · {t(label)}
          </button>
        ))}
      </section>
      <section className={panel}>
        <h2 className="mb-2 font-semibold">{t("scDetails")}</h2>
        <p className={hint + " mb-4"}>{t("scDesc")}</p>
        {data.items.length === 0 && <p>{t("scEmpty")}</p>}
        {data.items.map((line) => (
          <Item key={line.productId} line={line} scenario={scenario} />
        ))}
        {review?.quote === data.quote ? (
          <div className="mt-4 space-y-3 border-t border-ui-border pt-4">
            {data.orders.map((order) => (
              <p key={order.supplierId}>
                {
                  data.items.find((r) => r.supplier?.id === order.supplierId)
                    ?.supplier?.name
                }{" "}
                · {currency} {order.total}
              </p>
            ))}
            {data.transfers.map((tr) => (
              <p key={tr.productId}>
                {t("scMove")} ·{" "}
                {data.items.find((r) => r.productId === tr.productId)?.sku} ×{" "}
                {tr.quantity}
              </p>
            ))}
            <div className="flex flex-wrap gap-2">
              <button
                className={button}
                disabled={busy}
                onClick={() => setReview(null)}
              >
                {t("cancel")}
              </button>
              <button
                className={button + " bg-teal-800 text-white"}
                disabled={busy}
                onClick={confirm}
              >
                {t("scConfirm")} · {currency} {data.total}
              </button>
            </div>
          </div>
        ) : (
          <button
            className={button + " mt-4 bg-teal-800 text-white"}
            disabled={!actionable || busy}
            onClick={() =>
              setReview({ quote: data.quote, id: crypto.randomUUID() })
            }
          >
            {t("scReview")}
          </button>
        )}
      </section>
      {!busy && (
        <PaginationBar
          ariaLabel={t("scTitle")}
          page={page}
          hasPrevious={page > 1}
          hasNext={data.hasNext}
          onPrevious={() => move(page - 1)}
          onNext={() => move(page + 1)}
        />
      )}
    </div>
  );
}

function Planner({ storeId }: { storeId: string }) {
  const { t } = usePreferences();
  const { data, error, reload } = useApiResource(api.branches);
  const [params, setParams] = useState("");
  const [destination, setDestination] = useState("");
  const [dirty, setDirty] = useState(false);
  const branches =
    data?.filter((b) => b.storeId === storeId && !b.archivedAt) ?? [];
  const branch = destination || branches[0]?.id;
  function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const query = new URLSearchParams({ storeId });
    new FormData(e.currentTarget).forEach((v, k) => {
      if (v) query.set(k, String(v));
    });
    setParams(query.toString());
    setDirty(false);
  }
  if (error)
    return (
      <button className={button} onClick={reload}>
        {t("biRetry")}
      </button>
    );
  if (!data) return <p>{t("finLoading")}</p>;
  if (!branch) return <p>{t("scEmpty")}</p>;
  const numeric = [
    ["budget", "scBudget", "", 1000000000, 0.01],
    ["transferUnitCost", "scFee", 0, 100000, 0.01],
    ["transferDays", "scTransit", 1, 365, 1],
    ["annualCarryPct", "scRate", 20, 100, 1],
    ["orderCost", "scOrderCost", 0, 100000, 0.01],
  ] as const;
  const settings =
    params || new URLSearchParams({ storeId, branchId: branch }).toString();
  return (
    <div className="space-y-4">
      <form
        onSubmit={apply}
        onChange={() => setDirty(true)}
        className={
          panel + " grid grid-cols-2 items-end gap-3 text-sm lg:grid-cols-5"
        }
      >
        <label>
          {t("scDest")}
          <select
            name="branchId"
            value={branch}
            onChange={(e) => setDestination(e.target.value)}
            className={control}
          >
            {branches.map((b) => (
              <option value={b.id} key={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("scFrom")}
          <select key={branch} name="sourceBranchId" className={control}>
            <option value="">{t("scNo")}</option>
            {branches
              .filter((b) => b.id !== branch)
              .map((b) => (
                <option value={b.id} key={b.id}>
                  {b.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          {t("scDays")}
          <select name="days" defaultValue="60" className={control}>
            {[30, 60, 90].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label>
          {t("scLevel")}
          <select name="serviceLevel" defaultValue="95" className={control}>
            {[90, 95, 99].map((n) => (
              <option key={n} value={n}>
                {n}%
              </option>
            ))}
          </select>
        </label>
        {numeric.map(([name, key, value, max, step]) => (
          <label key={name}>
            {t(key)}
            <input
              type="number"
              min={0}
              max={max}
              step={step}
              name={name}
              defaultValue={value}
              required={name !== "budget"}
              className={control}
            />
          </label>
        ))}
        <button className={button + " bg-teal-800 text-white"}>
          {t("scApply")}
        </button>
      </form>
      {!dirty && <Quote key={settings} params={settings} />}
    </div>
  );
}
export default function SupplyPage() {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const { activeStoreId } = useStoreContext();
  return (
    <DashboardShell title={t("scTitle")} description={t("scIntro")}>
      {!canManage(auth?.user.role) ? (
        <p>{t("finForbidden")}</p>
      ) : activeStoreId ? (
        <Planner key={activeStoreId} storeId={activeStoreId} />
      ) : (
        <p>{t("finStore")}</p>
      )}
    </DashboardShell>
  );
}
