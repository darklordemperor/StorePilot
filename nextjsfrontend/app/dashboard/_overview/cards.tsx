import { usePreferences } from "@/components/app-preferences-provider";
import { type MetricBreakdown } from "./metrics";

export function SummaryCard({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note: string;
}) {
  return (
    <div className="min-w-0 rounded-md border border-ui-border bg-surface-muted p-5 shadow-ui-control">
      <div className="text-sm font-medium text-foreground-secondary">
        {label}
      </div>
      <div
        title={value}
        className="mt-2 truncate text-xl font-bold leading-tight tabular-nums text-foreground sm:text-2xl"
      >
        {value}
      </div>
      <p className="mt-2 text-xs leading-5 text-foreground-secondary">
        {note}
      </p>
    </div>
  );
}

export function MetricCard({ item }: { item: MetricBreakdown }) {
  const { t } = usePreferences();
  return (
    <div className="rounded-md border border-ui-border bg-surface p-4 shadow-ui-control">
      <div className="flex items-center gap-2">
        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
        <span className="text-sm font-semibold text-foreground">
          {item.label}
        </span>
      </div>
      <dl className="mt-4 space-y-2 text-xs">
        <div className="flex justify-between gap-3">
          <dt className="text-foreground-secondary">{t("value")}</dt>
          <dd className="font-semibold text-foreground">
            {item.value.toLocaleString()} {item.unit}
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-foreground-secondary">{t("metricMeaning")}</dt>
          <dd className="text-right font-semibold text-foreground">
            {item.detail}
          </dd>
        </div>
      </dl>
    </div>
  );
}
