"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api, type SalesTrends } from "@/lib/api";
import { plotPoints, reportUrl } from "@/lib/trend-visuals";
import { useApiResource } from "@/lib/use-api-resource";
import { usePreferences } from "./app-preferences-provider";

const metrics = {
  net: "branchNetSales",
  refunds: "branchRefunds",
  orders: "trendOrders",
} as const;
type Metric = keyof typeof metrics;

export function DailyTrendChart({ data, money }: { data: SalesTrends; money: (value: string) => string }) {
  const { t, language } = usePreferences();
  const gradient = useId();
  const { series } = data;
  const last = series.length - 1;
  const [index, setIndex] = useState(last);
  const metric = (useSearchParams().get("metric") ?? "net") as Metric;
  const setMetric = (key: Metric) => {
    if (key !== metric) window.history.pushState(null, "", reportUrl({ ...data.current, storeId: data.storeId }, key));
  };
  if (!series.length) return null;

  const values = series.map(row => Number(row[metric]));
  const points = plotPoints(values);
  const line = points.map(({ x, y }) => x + "," + y).join(" ");
  const point = points[index];
  const label = (row: SalesTrends["series"][number]) => metric === "orders"
    ? row.orders.toLocaleString(language)
    : money(row[metric]) + " " + data.currency;
  const selected = series[index].date + " · " + label(series[index]);
  const control = "grid size-10 shrink-0 place-items-center rounded-md border border-ui-border hover:bg-surface-muted disabled:opacity-40";

  return <div className="rounded-lg border border-ui-border p-3 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-base font-bold">{t("trendMetric")}</h3>
      <div role="group" aria-label={t("trendMetric")} className="flex flex-wrap gap-1 rounded-lg bg-surface-muted p-1">
        {(Object.keys(metrics) as Metric[]).map(key => <button type="button" key={key} aria-pressed={metric === key}
          className="min-h-10 rounded-md px-2 text-xs font-semibold aria-pressed:bg-surface aria-pressed:text-primary aria-pressed:shadow-ui-card sm:px-3 sm:text-sm"
          onClick={() => setMetric(key)}>{t(metrics[key])}</button>)}
      </div>
    </div>
    <div className="my-4 flex items-center gap-3">
      <button type="button" className={control} aria-label={t("trendEarlier")} disabled={index === 0} onClick={() => setIndex(index - 1)}><ChevronLeft size={18} aria-hidden /></button>
      <output className="min-w-0 flex-1 text-center font-bold">{selected}</output>
      <button type="button" className={control} aria-label={t("trendLater")} disabled={index === last} onClick={() => setIndex(index + 1)}><ChevronRight size={18} aria-hidden /></button>
    </div>
    <div className="mb-2 text-xs text-foreground-secondary">{label(series[values.indexOf(Math.max(...values))])}</div>
    <div className="relative mx-2 h-40 text-primary focus-within:outline-2 focus-within:outline-offset-4">
      <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full overflow-visible">
        <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".24" /><stop offset="1" stopColor="currentColor" stopOpacity=".02" />
        </linearGradient></defs>
        {[0,25,50,75,100].map(y => <path key={y} d={`M0 ${y}H100`} stroke="currentColor" opacity=".18" vectorEffect="non-scaling-stroke" strokeDasharray="4 4" />)}
        {last > 0 && <>
          <polygon points={`0,100 ${line} 100,100`} fill={`url(#${gradient})`} />
          <polyline points={line} fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" strokeWidth="2.5" strokeLinejoin="round" />
        </>}
        <path d={`M${point.x} 0V100`} stroke="currentColor" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
      </svg>
      <span aria-hidden className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-primary ring-2 ring-primary" style={{ left: point.x + "%", top: point.y + "%" }} />
      {last > 0 && <input type="range" min={0} max={last} step={1} value={index} aria-label={t("trendInspect")} aria-valuetext={selected}
        className="absolute inset-0 h-full w-full cursor-crosshair touch-pan-y opacity-0"
        onChange={event => setIndex(event.currentTarget.valueAsNumber)} />}
    </div>
    <div className="mt-3 flex justify-between text-xs text-foreground-secondary"><span>{series[0].date}</span>{last > 0 && <span>{series[last].date}</span>}</div>
    {metric === "refunds" && <RefundInspector key={selected} day={series[index]} storeId={data.storeId} />}
    <details className="mt-3 border-t border-ui-border pt-3">
      <summary className="cursor-pointer font-semibold">{t("trendTable")} · {t(metrics[metric])}</summary>
      <ul className="mt-2 max-h-64 overflow-auto">{series.map(day => <li className="flex justify-between gap-2 py-1" key={day.date}><span>{day.date}</span><span>{label(day)}</span></li>)}</ul>
    </details>
  </div>;
}

function RefundInspector({ day, storeId }: { day: SalesTrends["series"][number]; storeId: string }) {
  const { t } = usePreferences();
  const [expanded, setExpanded] = useState(false);
  return <div className="mt-3 rounded-lg bg-surface-muted p-3">
    <p>{t("refundFull")} · {day.fullRefunds} / {t("refundPartial")} · {day.partialRefunds}</p>
    {day.fullRefunds + day.partialRefunds > 0 && <button className="min-h-11 font-semibold text-primary underline"
      aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{t("refundInspect")}</button>}
    {expanded && <RefundLinks date={day.date} storeId={storeId} />}
  </div>;
}

function RefundLinks({ date, storeId }: { date: string; storeId: string }) {
  const { t } = usePreferences();
  const [page, setPage] = useState(1);
  const load = useCallback((token: string) => api.refundDay(token, storeId, date, page), [storeId, date, page]);
  const { data, error, reload } = useApiResource(load);
  if (error) return <p role="alert">{t("requestFailed")} <button onClick={reload}>{t("retry")}</button></p>;
  if (!data) return <p role="status">{t("loading")}</p>;
  return <>
    {!data.items.length && <p>{t("empty")}</p>}
    {data.items.map(order => <a key={order.id} className="block py-2 underline"
      href={`/dashboard/sales-orders?orderId=${encodeURIComponent(order.id)}`}>
      {order.orderNumber} · {t(order.full ? "refundFull" : "refundPartial")} · {order.amount}
    </a>)}
    {page > 1 && <button className="mr-4 py-2" onClick={() => setPage(page - 1)}>{t("previousPage")}</button>}
    {data.hasMore && <button className="py-2" onClick={() => setPage(page + 1)}>{t("nextPage")}</button>}
  </>;
}
