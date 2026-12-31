export function RankPanel({
  title,
  description,
  rows,
}: {
  title: string;
  description: string;
  rows: Array<{ label: string; meta: string; value: string; percent: number }>;
}) {
  return (
    <section className="rounded-md border border-ui-border bg-surface p-5 shadow-ui-card">
      <div>
        <h3 className="text-base font-bold text-foreground">
          {title}
        </h3>
        <p className="mt-2 text-sm leading-6 text-foreground-secondary">
          {description}
        </p>
      </div>
      <div className="mt-5 space-y-4">
        {rows.map((row, index) => (
          <div key={`${row.label}-${index}`}>
            <div className="flex items-start justify-between gap-4">
              <div className="flex gap-3">
                <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded bg-surface-muted text-xs font-semibold text-foreground-secondary">
                  {index + 1}
                </span>
                <div>
                  <div className="text-sm font-semibold text-foreground">
                    {row.label}
                  </div>
                  <div className="mt-1 text-xs text-foreground-secondary">
                    {row.meta}
                  </div>
                </div>
              </div>
              <div className="text-sm font-semibold text-foreground">
                {row.value}
              </div>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-muted">
              <div
                className="h-full rounded-full bg-gradient-to-r from-rose-500 to-amber-400"
                style={{ width: `${Math.max(8, Math.min(100, row.percent * 100))}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
