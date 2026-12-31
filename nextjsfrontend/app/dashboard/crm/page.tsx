"use client";

import { createSubmissionGate } from "@/lib/form-lifecycle";
import { useCallback, useState, type FormEvent } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { PaginationBar } from "@/components/dashboard-ui";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { api, type CrmReport, type SegmentCode } from "@/lib/api";
import { canManage } from "@/lib/roles";
import { BenefitsPanel, Campaigns } from "./market";
import { downloadCsv } from "@/lib/csv";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";

const panel =
  "min-w-0 rounded-xl border border-ui-border bg-surface p-4 space-y-3";
const hint = "text-sm text-foreground-secondary";
const field =
  "block min-w-0 w-full rounded-lg border border-ui-border bg-surface p-2 text-sm";
const btn =
  "rounded-lg border border-ui-border px-3 py-2 text-sm font-semibold disabled:opacity-50";
const primary = btn + " bg-teal-800 text-white";
const segments: SegmentCode[] = [
  "NONE",
  "ACTIVE",
  "CHAMPION",
  "AT_RISK",
  "DORMANT",
  "LAPSED",
];
type Cell = { start: string; column: number };

function Metrics({ rows }: { rows: [string, string | number | null][] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {rows.map(([label, value]) => (
        <div key={label} className="min-w-0 break-words">
          <dt className={hint}>{label}</dt>
          <dd className="font-semibold tabular-nums">{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

function Profile({
  store,
  id,
  revision,
}: {
  store: string;
  id: string;
  revision: number;
}) {
  const { t } = usePreferences();
  const { timezone } = useStoreContext();
  const [days, setDays] = useState(90);
  const load = useCallback(
    (token: string) => api.crmProfile(token, store, id, days),
    [store, id, days],
  );
  const { data, error, reload } = useApiResource(load, revision);
  return (
    <section className="space-y-3 rounded-xl bg-surface-muted p-4">
      <label className="block max-w-52 text-sm">
        {t("crmPeriod")}
        <select
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
          className={field}
        >
          {[30, 90, 180, 365].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      {error ? (
        <button className={btn} onClick={reload}>
          {t("biRetry")}
        </button>
      ) : !data ? (
        <p role="status">{t("finLoading")}</p>
      ) : (
        <>
          <Metrics
            rows={[
              [t("crmTotal"), data.retained],
              [t("crmProfit"), data.profit],
              [t("crmAvg"), data.average],
              [t("crmOrders"), data.per30],
              [t("crmOrdersCount"), data.count],
              [t("crmBalance"), data.points],
              [
                t("crmTop"),
                data.products.map((p) => p.name + " × " + p.units).join(", ") ||
                  null,
              ],
              [
                t("crmCat"),
                data.categories
                  .map((p) => p.name + " × " + p.units)
                  .join(", ") || null,
              ],
            ]}
          />
          <BenefitsPanel store={store} id={id} refresh={reload} />
          <h4 className="font-semibold">{t("crmTimeline")}</h4>
          {!data.events.length && <p>—</p>}
          {data.events.map((event, i) => (
            <div
              key={i}
              className="flex flex-wrap justify-between gap-2 border-t border-ui-border pt-2 text-sm"
            >
              <time>
                {new Date(event.at).toLocaleDateString("sv-SE", {
                  timeZone: timezone,
                })}
              </time>
              <span className="break-all">
                {t(`crm${event.kind}`)} · {event.reference}
              </span>
              <strong>{event.value}</strong>
            </div>
          ))}
          {data.snapshots.length > 0 && (
            <h4 className={hint}>{t("crmSnapshots")}</h4>
          )}
          {data.snapshots.map((s) => (
            <p key={s.until + s.policy} className="text-sm">
              {s.until} · {s.policy} ·{" "}
              {s.path.map((k) => t(`crm${k}`)).join(" → ")}
            </p>
          ))}
        </>
      )}
    </section>
  );
}

function Cohorts({
  rows,
  select,
  active,
}: {
  rows: CrmReport["cohorts"];
  select: (cell?: Cell) => void;
  active?: Cell;
}) {
  const { t } = usePreferences();
  const [metric, setMetric] = useState<"retention" | "revenueRetention">(
    "retention",
  );
  function csv() {
    downloadCsv("crm-cohorts.csv", [
      ["first", "period", "buyers", "receipts", "retention_pct", "revenue_pct"],
      ...rows.flatMap((r) =>
        r.cells.map((c) => [
          r.start,
          c.period,
          c.count,
          c.revenue,
          c.retention ?? "",
          c.revenueRetention ?? "",
        ]),
      ),
    ]);
  }
  return (
    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">{t("crmHeat")}</h2>
        <button className={btn} onClick={csv}>
          {t("crmExport")}
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {(["retention", "revenueRetention"] as const).map((k) => (
          <button
            key={k}
            className={metric === k ? primary : btn}
            aria-pressed={k === metric}
            onClick={() => setMetric(k)}
          >
            {t(k === "retention" ? "crmRate" : "crmMoney")}
          </button>
        ))}
      </div>
      <p className={hint}>{t("crmHelp")}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[570px] border-separate text-center text-sm">
          <thead>
            <tr>
              <th>{t("crmMonthLabel")}</th>
              {rows.map((r, i) => (
                <th key={r.start}>+{i}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.start}>
                <th>{row.start}</th>
                {row.cells.map((c, column) => {
                  const v = c[metric];
                  return (
                    <td key={c.period}>
                      {v === null ? (
                        "—"
                      ) : (
                        <button
                          className={
                            "w-full rounded-md py-2 font-medium " +
                            (v >= 70
                              ? "bg-teal-800 text-white"
                              : v >= 35
                                ? "bg-teal-200 text-teal-950"
                                : "bg-slate-100 text-slate-900")
                          }
                          aria-pressed={
                            active?.start === row.start &&
                            active.column === column
                          }
                          aria-label={
                            row.start + " → " + c.period + " · " + v + "%"
                          }
                          onClick={() => select({ start: row.start, column })}
                        >
                          {v}% · {c.count}
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {active && (
        <button className={btn} onClick={() => select()}>
          {t("crmClear")} · {active.start} +{active.column}
        </button>
      )}
    </section>
  );
}

function Matrix({ moves }: { moves: CrmReport["moves"] }) {
  const { t } = usePreferences();
  return (
    <details className={panel}>
      <summary className="cursor-pointer font-semibold">
        {t("crmMatrix")}
      </summary>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[660px] text-center text-sm">
          <thead>
            <tr>
              <th>{t("crmFrom")}</th>
              {segments.map((k) => (
                <th key={k}>{t(`crm${k}`)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {segments.map((from) => (
              <tr className="border-t border-ui-border" key={from}>
                <th className="py-2">{t(`crm${from}`)}</th>
                {segments.map((to) => (
                  <td key={to}>
                    {moves.find((m) => m.from === from && m.to === to)?.count ??
                      0}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Checks({ data }: { data: CrmReport }) {
  const { t } = usePreferences();
  const { valueTest: v, riskTest: r } = data;
  const rate = (n: number | null) =>
    n === null ? "—" : Number((n * 100).toFixed(1)) + "%";
  return (
    <section className={panel}>
      <h2 className="font-semibold">{t("crmCompare")}</h2>
      <Metrics
        rows={[
          [t("crmError"), (v.mae ?? "—") + " / " + (v.baselineMae ?? "—")],
          [t("crmSamples") + " · " + t("crmValue"), v.samples],
          [t("crmPrecision"), rate(r.precision)],
          [t("crmRecall"), rate(r.recall)],
        ]}
      />
      <p className={hint}>
        {t("crmSamples")} · {t("crmRisk")} {r.tp + r.tn + r.fp + r.fn} ·{" "}
        {t("crmExplain")}
      </p>
      <p className={hint}>{t("crmModel")}</p>
      <details>
        <summary className="cursor-pointer font-semibold">
          {t("mkTrial")}
        </summary>
        <p className={hint}>{t("mkTrialNote")}</p>
        <Metrics
          rows={[
            [t("mkMae"), data.alternative.mae],
            [t("crmSamples"), data.alternative.sample],
            [t("crmPrecision"), rate(data.alternative.precision)],
            [t("crmRecall"), rate(data.alternative.recall)],
          ]}
        />
      </details>
      {(!v.samples ||
        Number(v.mae) >= Number(v.baselineMae) ||
        !r.precision ||
        !r.recall) && (
        <p className="rounded-lg bg-amber-100 p-3 text-sm text-amber-950">
          {t("crmWeak")}
        </p>
      )}
    </section>
  );
}

function Results({ store, query }: { store: string; query: string }) {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const { currency } = useStoreContext();
  const [page, setPage] = useState(1);
  const [active, setActive] = useState<Cell>();
  const [open, setOpen] = useState("");
  const [saved, setSaved] = useState<number>();
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const params =
    query +
    "&limit=10&page=" +
    page +
    (active ? "&cohort=" + active.start + "&column=" + active.column : "");
  const load = useCallback(
    (token: string) => api.crmReport(token, params),
    [params],
  );
  const { data, error, reload } = useApiResource(load);
  function move(n: number) {
    setPage(n);
    setOpen("");
    setSaved(undefined);
  }
  const [submission] = useState(createSubmissionGate);
  async function save() {
    if (!auth || saving || !submission.enter()) return;
    setSaving(true);
    try {
      const result = await api.saveCrm(auth.accessToken, params);
      clearResourceCache("/crm");
      setRevision((n) => n + 1);
      setSaved(result.count);
    } catch {
      setSaved(-1);
    } finally {
      submission.release();
      setSaving(false);
    }
  }
  if (error)
    return (
      <button className={btn} onClick={reload}>
        {t("biRetry")}
      </button>
    );
  if (!data) return <p role="status">{t("finLoading")}</p>;
  return (
    <>
      <p className={hint}>
        {t("crmAsOf")} {data.until} · {currency}
      </p>
      <Checks data={data} />
      <Cohorts
        rows={data.cohorts}
        active={active}
        select={(cell) => {
          if (!saving) {
            setActive(cell);
            move(1);
          }
        }}
      />
      <Matrix moves={data.moves} />
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">
            {t("crmRank")} · {data.count}
          </h2>
          <button
            disabled={!data.items.length || saving}
            className={btn}
            onClick={save}
          >
            {t("crmSave")}
          </button>
        </div>
        {saved !== undefined && (
          <p role="status">
            {saved < 0 ? t("biRetry") : t("crmSaved") + " · " + saved}
          </p>
        )}
        {!data.items.length && <p>{t("crmEmpty")}</p>}
        {data.items.map((item) => (
          <article
            key={item.id}
            className="space-y-3 border-t border-ui-border py-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="break-all font-semibold">{item.name}</h3>
              <button
                className={btn}
                aria-expanded={open === item.id}
                onClick={() => setOpen(open === item.id ? "" : item.id)}
              >
                {t("crmProfile")}
              </button>
            </div>
            <Metrics
              rows={[
                [t("crmRevenue"), item.revenue],
                [t("crmActual"), item.profit],
                [t("crmValue"), item.forecast ?? t("crmMissing")],
                [t("crmActive"), item.activeDays],
                [
                  t("crmRisk"),
                  t(`crm${item.risk.band}`) +
                    (item.risk.score === null
                      ? ""
                      : " · " + item.risk.score + "/100"),
                ],
                [
                  t("crmGap"),
                  (item.risk.idle ?? "—") + " / " + (item.risk.cadence ?? "—"),
                ],
              ]}
            />
            <p className={hint}>{t("crmPath")}</p>
            <p>{item.path.map((k) => t(`crm${k}`)).join(" → ")}</p>
            {open === item.id && (
              <Profile key={item.id} store={store} id={item.id} revision={revision} />
            )}
          </article>
        ))}
        {!saving && (
          <PaginationBar
            ariaLabel={t("crmRank")}
            page={page}
            hasPrevious={page > 1}
            hasNext={page * 10 < data.count}
            onPrevious={() => move(page - 1)}
            onNext={() => move(page + 1)}
          />
        )}
      </section>
    </>
  );
}

function Workspace({ store }: { store: string }) {
  const { t } = usePreferences();
  const [query, setQuery] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [dirty, setDirty] = useState(false);
  function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const params = new URLSearchParams();
    new FormData(e.currentTarget).forEach((v, k) => {
      if (v) params.set(k, String(v));
    });
    if (Number(params.get("idle")) >= Number(params.get("dormant"))) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setQuery(params.toString());
    setDirty(false);
  }
  const rules = [
    ["idle", "crmIdle", 14, 1, 55],
    ["dormant", "crmDormant", 28, 2, 56],
    ["frequency", "crmFreq", 3, 1, 1000],
    ["monetary", "crmSpend", 100, 0, 1000000000],
  ] as const;
  return (
    <div className="min-w-0 space-y-4">
      <form onSubmit={apply} onChange={() => setDirty(true)} className={panel}>
        <div className="grid items-end gap-3 text-sm sm:grid-cols-3">
          <label>
            {t("crmName")}
            <input className={field} name="search" maxLength={100} />
          </label>
          <label>
            {t("crmUnit")}
            <select name="unit" className={field}>
              <option value="month">{t("crmMonth")}</option>
              <option value="week">{t("crmWeek")}</option>
            </select>
          </label>
          <button className={primary}>{t("crmApply")}</button>
        </div>
        <details>
          <summary className="cursor-pointer text-sm">{t("crmRules")}</summary>
          <div className="mt-3 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
            {rules.map(([name, key, n, min, max]) => (
              <label key={name}>
                {t(key)}
                <input
                  className={field}
                  type="number"
                  name={name}
                  required
                  defaultValue={n}
                  min={min}
                  max={max}
                />
              </label>
            ))}
          </div>
        </details>
        {invalid && <p role="alert">{t("crmInvalid")}</p>}
      </form>
      {!dirty && (
        <Results
          key={query}
          store={store}
          query={"storeId=" + store + "&" + query}
        />
      )}
    </div>
  );
}
export default function CrmPage() {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const { activeStoreId } = useStoreContext();
  return (
    <DashboardShell title={t("crmTitle")} description={t("crmIntro")}>
      {!canManage(auth?.user.role) ? (
        <p>{t("finForbidden")}</p>
      ) : activeStoreId ? (
        <div className="space-y-4" key={activeStoreId}>
          <Campaigns store={activeStoreId} />
          <Workspace store={activeStoreId} />
        </div>
      ) : (
        <p>{t("finStore")}</p>
      )}
    </DashboardShell>
  );
}
