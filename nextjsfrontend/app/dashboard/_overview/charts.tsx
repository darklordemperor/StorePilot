import { useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import type { StatisticsResponse } from "@/lib/api";
import chartStyles from "../charts.module.css";
import { type MetricBreakdown, metricColors } from "./metrics";

export function ChartPanel({
  icon,
  title,
  description,
  detail,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  detail: string;
  children: React.ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-md border border-ui-border bg-surface shadow-ui-card">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-ui-border p-5">
        <div>
          <div className="flex items-center gap-2 text-base font-bold text-foreground">
            <span className="text-foreground-muted">{icon}</span>
            {title}
          </div>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-foreground-secondary">
            {description}
          </p>
          <p className="mt-2 text-xs font-semibold text-foreground-secondary">
            {detail}
          </p>
        </div>
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

function ChartData({ title, headers, rows, selected, onSelect }: {
  title: string; headers: string[]; rows: string[][]; selected: number; onSelect: (index: number) => void;
}) {
  const { t } = usePreferences();
  if (!rows.length) return <p role="status">{t("empty")}</p>;
  const active = rows[selected] ?? rows[0];
  return <div className="mt-4 min-w-0 space-y-3 text-sm tabular-nums">
    <select aria-label={title} className="min-h-11 w-full rounded-md border border-control-border bg-surface px-3"
      onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
        if (!step) return;
        event.preventDefault();
        onSelect(Math.max(0, Math.min(rows.length - 1, event.currentTarget.selectedIndex + step)));
      }}
      value={rows.indexOf(active)} onChange={e => onSelect(Number(e.target.value))}>
      {rows.map(([key], i) => <option key={key} value={i}>{key}</option>)}
    </select>
    <output className="block rounded-md bg-surface-muted p-3">{active.map((v, i) => headers[i] + " " + v).join(" · ")}</output>
    <details>
      <summary className="cursor-pointer py-2 font-semibold">{t("chartDetails")} · {title}</summary>
      <div className="max-h-64 overflow-auto" tabIndex={0} role="region" aria-label={title}>
        <table className="w-full text-right text-xs">
          <caption className="sr-only">{title}</caption>
          <thead><tr>{headers.map(h => <th key={h} scope="col" className="p-2">{h}</th>)}</tr></thead>
          <tbody>{rows.map(([key, ...values]) => <tr key={key} className="border-t border-ui-border">
            <th scope="row" className="whitespace-nowrap p-2 text-left">{key}</th>
            {values.map((v, i) => <td key={headers[i+1]} className="p-2">{v}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </details>
  </div>;
}

export function StackedActivityChart({
  statistics,
  labels,
}: {
  statistics: StatisticsResponse;
  labels: string[];
}) {
  const { t, language } = usePreferences();
  const [selected, select] = useState(0);
  const rows = statistics.series.map(row => [row.date, ...[row.orderCount, row.productBuyCount, row.customerCount, row.productReturnCount].map(n => n.toLocaleString(language))]);
  const max = Math.max(
    ...statistics.series.map(
      (item) =>
        item.orderCount +
        item.productBuyCount +
        item.customerCount +
        item.productReturnCount,
    ),
    1,
  );
  const ticks = [
    ...new Set([max, Math.round((max * 2) / 3), Math.round(max / 3), 0]),
  ];

  return (
    <div>
      <div className="mb-4 flex flex-wrap justify-end gap-3 text-xs font-semibold text-foreground-secondary">
        {labels.map((label, index) => (
          <span key={label} className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: metricColors[index] }}
            />
            {label}
          </span>
        ))}
      </div>
      <div className={`${chartStyles.plot} h-80 rounded-lg py-5 pr-4 pl-12 sm:pl-14`}>
        <div className="relative isolate flex h-full items-end gap-0.5 border-b border-l border-ui-border px-1 sm:gap-1 sm:px-2">
          {ticks.map((tick) => (
            <div
              key={tick}
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 -z-10 border-t border-ui-border"
              style={{ bottom: `${(tick / max) * 100}%` }}
            >
              <span className="absolute right-full -translate-y-1/2 pr-2 text-[11px] font-medium tabular-nums text-foreground-muted">
                {tick}
              </span>
            </div>
          ))}
          {statistics.series.map((item, index) => {
            const segments = [
              item.orderCount,
              item.productBuyCount,
              item.customerCount,
              item.productReturnCount,
            ];
            const total = segments.reduce((sum, value) => sum + value, 0);
            const description = [
              item.date,
              ...segments.map((value, index) => `${labels[index]} ${value.toLocaleString()}`),
            ].join(" · ");

            return (
              <div
                key={item.date}
                className={`flex h-full min-w-0 flex-1 items-end justify-center ${index === selected ? "border-b-4 border-primary bg-surface-muted" : ""}`}
                role="img"
                aria-label={description}
                title={description}
              >
                {total > 0 && (
                  <div
                    className={`${chartStyles.bar} flex flex-col overflow-hidden rounded-t-sm`}
                    style={{ height: `${(total / max) * 100}%` }}
                  >
                    {segments.map((value, segmentIndex) => (
                      value > 0 && (
                        <span
                          key={segmentIndex}
                          className={`${chartStyles.segment} flex-none`}
                          style={{
                            height: `${(value / total) * 100}%`,
                            backgroundColor: metricColors[segmentIndex],
                          }}
                        />
                      )
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="mt-3 flex justify-between text-xs text-foreground-secondary">
        <span>{statistics.series[0]?.date}</span>
        <span>{statistics.series[statistics.series.length - 1]?.date}</span>
      </div>
      <ChartData title={t("dailyOperationsStack")} headers={[t("chartDate"), ...labels]} rows={rows} selected={selected} onSelect={select} />
    </div>
  );
}

export function DonutShareChart({
  breakdown,
  totalLabel,
}: {
  breakdown: MetricBreakdown[];
  totalLabel: string;
}) {
  const { t, language } = usePreferences();
  const [selected, select] = useState(0);
  const total = breakdown.reduce((sum, item) => sum + item.value, 0);
  const stops: string[] = [];
  let cumulative = 0;
  for (const item of breakdown) {
    if (item.value > 0) {
      const start = (cumulative / total) * 360;
      cumulative += item.value;
      const end = (cumulative / total) * 360;
      stops.push(`${item.color} ${start}deg ${end}deg`);
    }
  }

  return (
    <div className="grid min-h-80 items-center gap-6">
      <div
        className={`${chartStyles.donut} relative isolate mx-auto mb-2 grid aspect-square w-56 max-w-full place-items-center rounded-full`}
        style={{ backgroundImage: stops.length ? `conic-gradient(${stops.join(", ")})` : undefined }}
      >
        <div className={`${chartStyles.donutCenter} relative grid aspect-square w-[56%] place-items-center rounded-full text-center`}>
          <div>
            <div className="text-[11px] font-medium text-foreground-secondary">
              {totalLabel}
            </div>
            <div className="mt-1 text-lg font-bold tabular-nums text-foreground">
              {total.toLocaleString()}
            </div>
          </div>
        </div>
      </div>
      <div className="space-y-3">
        {breakdown.map((item, index) => {
          const percent = total > 0 ? (item.value / total) * 100 : 0;

          return (
            <div
              key={item.label}
              className={`flex items-center justify-between gap-4 border-b border-ui-border pb-2 text-sm last:border-0 ${index === selected ? "font-bold underline underline-offset-4" : ""}`}
            >
              <span className="flex items-center gap-2 text-foreground-secondary">
                <span
                  className="h-2.5 w-2.5 rounded-sm"
                  style={{ backgroundColor: item.color }}
                />
                {item.label}
              </span>
              <span className="text-right font-semibold text-foreground">
                {total > 0 ? percent.toFixed(1) + "%" : "—"} · {item.value.toLocaleString(language)}
              </span>
            </div>
          );
        })}
      </div>
      <ChartData title={t("operationalShare")} headers={[t("chartLabel"), t("chartValue"), t("chartShare")]}
        rows={total > 0 ? breakdown.map(item => [item.label, item.value.toLocaleString(language), (item.value / total * 100).toFixed(1) + "%"]) : []}
        selected={selected} onSelect={select} />
    </div>
  );
}
