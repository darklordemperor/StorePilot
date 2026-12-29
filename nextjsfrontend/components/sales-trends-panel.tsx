"use client";

import { useCallback, useState } from "react";
import { api, type BranchPerformanceQuery, type SalesTrends } from "@/lib/api";
import { useApiResource } from "@/lib/use-api-resource";
import { usePreferences } from "./app-preferences-provider";
import { Section } from "./dashboard-ui";
import { DailyTrendChart } from "./daily-trend-chart";
import { buyerMix, direction, percentage } from "@/lib/trend-visuals";

function Bar({ value, max, previous = false }: { value: number; max: number; previous?: boolean }) {
  return <span aria-hidden className="block h-2 overflow-hidden rounded-full bg-surface-muted">
    <span className={previous ? "block h-full rounded-full bg-foreground-secondary" : "block h-full rounded-full bg-primary"}
      style={{ width: percentage(value, max) + "%" }} />
  </span>;
}

export function SalesTrendsPanel({ range, storeId }: { range: BranchPerformanceQuery; storeId: string }) {
  const { t } = usePreferences();
  const days = (Date.parse(range.endDate) - Date.parse(range.startDate)) / 86400000 + 1;
  return <Section title={t("trendTitle")}>
    {storeId && days >= 1 && days <= 90
      ? <SalesReport range={range} storeId={storeId} />
      : <p>{t("trendSelect")}</p>}
  </Section>;
}

function SalesReport({ range, storeId }: { range: BranchPerformanceQuery; storeId: string }) {
  const { t } = usePreferences();
  const load = useCallback((token: string) => api.salesTrends(token, { ...range, storeId }), [range, storeId]);
  const { data, isLoading, error, reload } = useApiResource(load);
  if (isLoading) return <p role="status">{t("loading")}</p>;
  if (error || !data || data.storeId !== storeId) return <p role="alert">{t("requestFailed")} <button className="underline" onClick={reload}>{t("retry")}</button></p>;
  return <Figures key={storeId + range.startDate + range.endDate} data={data} />;
}

function Figures({ data }: { data: SalesTrends }) {
  const { t, language } = usePreferences();
  const [units, setUnits] = useState(false);
  const { current, previous, customers } = data;
  const mix = buyerMix(customers.newBuyers, customers.returningBuyers);
  const movement = direction(data.netChange);
  const arrow = { trendUp: "↑", trendDown: "↓", trendFlat: "→" }[movement];
  const products = units ? data.byUnits : data.bySales;
  const productValues = products.map(p => units ? p.units : Number(p.net));
  const branchMax = data.branches.reduce((max, b) => Math.max(max, Number(b.current), Number(b.previous)), 0);
  const format = new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (value: string | null) => value === null ? "—" : format.format(value as `${number}`);
  const cards = [
    [t("branchNetSales"), money(current.net), current.startDate + " – " + current.endDate],
    [t("trendPrevious"), money(previous.net), previous.startDate + " – " + previous.endDate],
    [t("trendChange"), arrow + " " + money(data.netChange), t(movement) + " · " + (data.netChangePct === null ? t("trendUnavailable") : data.netChangePct + "%")],
    [t("branchRefunds"), money(current.refunds), current.refundPct === null ? "—" : current.refundPct + "%"],
    [t("trendAverage"), money(current.netPerOrder), t("trendOrders") + " · " + current.orders],
    [t("refundFull") + " / " + t("refundPartial"), current.fullRefunds + " / " + current.partialRefunds],
    [t("trendGuest"), customers.guestOrders + " / " + money(customers.guestNet)],
    [t("trendIdentified"), money(customers.identifiedNet)],
  ];
  return <div className="space-y-4 text-sm tabular-nums [overflow-wrap:anywhere]">
    <p className="font-semibold">{data.currency} · {data.timezone}</p>
    <p className="text-foreground-secondary">{t("trendHelp")}</p>
    {!current.orders && <p role="status">{t("trendEmpty")}</p>}
    <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map(([title, value, note], index) => <div key={title} className={index === 0 ? "rounded-lg border border-primary bg-selected p-3" : "rounded-lg border border-ui-border p-3"}>
        <dt className="text-foreground-secondary">{title}</dt>
        <dd className={index === 2 && movement !== "trendFlat" ? "my-1 text-xl font-bold " + (movement === "trendUp" ? "text-success" : "text-danger") : "my-1 text-xl font-bold"}>{value}</dd>
        {note && <dd className="text-xs text-foreground-secondary">{note}</dd>}
      </div>)}
    </dl>
    <div className="rounded-lg bg-surface-muted p-4">
      <h3 className="font-bold">{t("buyerMix")} · {mix.total}</h3>
      {mix.total ? <>
        <div aria-hidden className="my-3 flex h-3 overflow-hidden rounded-full bg-foreground-secondary">
          <span className="bg-primary" style={{ width: mix.fresh + "%" }} />
        </div>
        <div className="flex flex-wrap justify-between gap-2 font-semibold">
          <span>{t("buyerNew")} · {customers.newBuyers} ({mix.fresh}%)</span>
          <span>{t("buyerReturning")} · {customers.returningBuyers} ({mix.returning}%)</span>
        </div>
      </> : <p>{t("buyerNone")}</p>}
      <p className="mt-2 text-xs text-foreground-secondary">{t("buyerHelp")}</p>
    </div>
    <DailyTrendChart data={data} money={money} />
    {data.unallocatedNet !== "0.00" && <p role="alert">{t("trendResidual")} · {money(data.unallocatedNet)}</p>}
    <div className="grid gap-6 lg:grid-cols-2">
      <div>
        <h3 className="mb-2 font-bold">{t("trendBranches")}</h3>
        <p className="mb-3 flex flex-wrap gap-3 text-xs">
          <span><span aria-hidden className="mr-1 inline-block size-2 rounded-full bg-primary" />{t("trendCurrent")}</span>
          <span><span aria-hidden className="mr-1 inline-block size-2 rounded-full bg-foreground-secondary" />{t("trendPrevious")}</span>
        </p>
        {data.branches.map(b => <details key={b.id} className="border-b border-ui-border py-2">
          <summary className="cursor-pointer font-semibold">{b.name}
            <span className="mt-2 grid grid-cols-[minmax(0,1fr)_minmax(5rem,auto)] items-center gap-x-3 gap-y-1 text-right text-xs">
              <Bar value={Number(b.current)} max={branchMax} />
              <span><span className="sr-only">{t("trendCurrent")} </span>{money(b.current)}</span>
              <Bar value={Number(b.previous)} max={branchMax} previous />
              <span className="text-foreground-secondary"><span className="sr-only">{t("trendPrevious")} </span>{money(b.previous)}</span>
            </span>
          </summary>
          <p className="mt-2">{current.startDate} – {current.endDate} · {money(b.current)} · {t("trendOrders")} {b.orders}</p>
          <p>{previous.startDate} – {previous.endDate} · {money(b.previous)} · {t("trendOrders")} {b.previousOrders}</p>
        </details>)}
      </div>
      {data.bySales.length > 0 && <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold">{t("trendProducts")}</h3>
          <select aria-label={t("trendProducts")} className="rounded border border-control-border bg-surface p-2" value={units ? "units" : "net"} onChange={e => setUnits(e.target.value === "units")}>
            <option value="net">{t("branchNetSales")}</option><option value="units">{t("trendUnits")}</option>
          </select>
        </div>
        <ol>{products.map((p, i) => <li key={p.id} className="space-y-2 border-b border-ui-border py-3">
          <div className="flex flex-wrap justify-between gap-2">
            <span>{i + 1}. {p.name} × {p.units}</span><span>{money(p.net)} · {p.sharePct === null ? "—" : p.sharePct + "%"}</span>
          </div>
          <Bar value={productValues[i]} max={productValues[0]} />
        </li>)}</ol>
      </div>}
    </div>
  </div>;
}
