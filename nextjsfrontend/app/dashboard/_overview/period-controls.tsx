import { usePreferences } from "@/components/app-preferences-provider";
import type { StatisticsPeriod } from "@/lib/api";

/** This year and the ones before it. */
const YEARS_SHOWN = 5;

export function PeriodControls({
  period,
  setPeriod,
  month,
  setMonth,
  year,
  setYear,
}: {
  period: StatisticsPeriod;
  setPeriod: (period: StatisticsPeriod) => void;
  month: number;
  setMonth: (month: number) => void;
  year: number;
  setYear: (year: number) => void;
}) {
  const { t, language } = usePreferences();
  const monthName = new Intl.DateTimeFormat(language, { month: "short", timeZone: "UTC" });
  const months = Array.from({ length: 12 }, (_, index) => monthName.format(new Date(Date.UTC(2026, index, 1))));
  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: YEARS_SHOWN }, (_, index) => thisYear - index);
  const periods = { week: t("periodWeek"), month: t("periodMonth"), year: t("periodYear") };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex h-10 overflow-hidden rounded-md border border-ui-border bg-surface text-sm font-semibold shadow-ui-control">
        {(["week", "month", "year"] as const).map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setPeriod(item)}
            aria-pressed={period === item}
            className={`cursor-pointer px-4 transition ${
              period === item
                ? "bg-selected text-selected-foreground"
                : "text-foreground-secondary hover:bg-surface-muted"
            }`}
          >
            {periods[item]}
          </button>
        ))}
      </div>
      {period === "month" ? (
        <select
          aria-label={periods.month}
          value={month}
          onChange={(event) => setMonth(Number(event.target.value))}
          className="h-10 min-w-22 cursor-pointer rounded-md border border-control-border bg-surface px-3 text-sm font-semibold text-foreground shadow-ui-field transition hover:border-primary/60 hover:bg-surface-muted/60"
        >
          {months.map((label, index) => (
            <option key={label} value={index + 1}>
              {label}
            </option>
          ))}
        </select>
      ) : null}
      {period !== "week" ? (
        <select
          aria-label={periods.year}
          value={year}
          onChange={(event) => setYear(Number(event.target.value))}
          className="h-10 min-w-24 cursor-pointer rounded-md border border-control-border bg-surface px-3 text-sm font-semibold text-foreground shadow-ui-field transition hover:border-primary/60 hover:bg-surface-muted/60"
        >
          {years.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
}
