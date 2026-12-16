"use client";

import Link from "next/link";
import React, { useEffect, useRef, useState, type PointerEvent } from "react";
import { usePreferences } from "./app-preferences-provider";

export function PageAction({
  children,
  onClick,
  href,
  type = "button",
  disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void | Promise<unknown>;
  href?: string;
  type?: "button" | "submit" | "reset";
  disabled?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const className =
    "ui-primary-depth inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-bold text-primary-foreground transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-primary";

  if (href) {
    return (
      <Link href={href} className={className}>
        {children}
      </Link>
    );
  }

  function handleClick() {
    if (disabled || pending || !onClick) return;
    const result = onClick();
    if (result && typeof (result as Promise<unknown>).finally === "function") {
      setPending(true);
      void (result as Promise<unknown>).finally(() => setPending(false));
    }
  }

  return (
    <button
      type={type}
      onClick={onClick ? handleClick : undefined}
      disabled={disabled || pending}
      className={className}
    >
      {children}
    </button>
  );
}

export function Section({
  title,
  children,
  aside,
}: {
  title: string;
  children: React.ReactNode;
  aside?: React.ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-lg border border-ui-border/80 bg-surface shadow-ui-card">
      <div className="flex items-center justify-between gap-4 border-b border-ui-border/80 px-5 py-4">
        <h2 className="text-base font-bold text-foreground">{title}</h2>
        {aside}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

export function StatCard({
  label,
  value,
  change,
  tone = "slate",
}: {
  label: string;
  value: string;
  change: string;
  tone?: "emerald" | "blue" | "amber" | "rose" | "slate";
}) {
  const tones = {
    emerald: "bg-success-surface text-success border-emerald-100 dark:border-emerald-900",
    blue: "bg-sky-50 text-sky-700 border-sky-100 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-900",
    amber: "bg-warning-surface text-warning border-amber-100 dark:border-amber-900",
    rose: "bg-danger-surface text-danger border-rose-100 dark:border-rose-900",
    slate: "bg-surface-muted text-foreground-secondary border-ui-border",
  };

  return (
    <div className="min-w-0 rounded-lg border border-ui-border/80 bg-surface p-5 shadow-ui-card">
      <div className="text-sm font-semibold text-foreground-secondary">{label}</div>
      <div
        title={value}
        className="mt-3 truncate text-2xl font-bold leading-tight tabular-nums text-foreground 2xl:text-3xl"
      >
        {value}
      </div>
      <div className={`mt-4 inline-flex rounded-md border px-2 py-1 text-xs font-semibold ${tones[tone]}`}>
        {change}
      </div>
    </div>
  );
}

const MIN_COLUMN_WIDTH = 72;

export function DataTable({
  columns,
  rows,
  stackOnMobile = false,
}: {
  columns: string[];
  rows: Array<Array<React.ReactNode>>;
  stackOnMobile?: boolean;
}) {
  const { t } = usePreferences();
  const scroller = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const [columnWidths, setColumnWidths] = useState<number[] | null>(null);
  const [resizingColumn, setResizingColumn] = useState<number | null>(null);
  const dragRef = useRef<{
    colIndex: number;
    startX: number;
    startWidth: number;
  } | null>(null);

  const activeWidths =
    columnWidths && columnWidths.length === columns.length ? columnWidths : null;

  useEffect(() => {
    const region = scroller.current;
    const content = table.current;
    if (!region || !content) return;
    const observer = new ResizeObserver(() => {
      if (region.scrollWidth > region.clientWidth) {
        region.tabIndex = 0;
        region.setAttribute("role", "region");
        region.setAttribute("aria-label", t("scrollableTable"));
      } else {
        region.removeAttribute("tabindex");
        region.removeAttribute("role");
        region.removeAttribute("aria-label");
      }
    });
    observer.observe(region);
    observer.observe(content);
    return () => observer.disconnect();
  }, [t]);

  function measureColumnWidths(): number[] {
    const headers = table.current?.querySelectorAll("thead th");
    if (!headers || headers.length !== columns.length) {
      return columns.map(() => 140);
    }
    return Array.from(headers).map((th) =>
      Math.max(MIN_COLUMN_WIDTH, Math.round(th.getBoundingClientRect().width)),
    );
  }

  function handleColumnResizeStart(
    colIndex: number,
    event: PointerEvent<HTMLDivElement>,
  ) {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const snapshot = activeWidths ?? measureColumnWidths();
    setColumnWidths(snapshot);
    dragRef.current = {
      colIndex,
      startX: event.clientX,
      startWidth: snapshot[colIndex] ?? 140,
    };
    setResizingColumn(colIndex);
  }

  function handleColumnResizeMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    const nextWidth = Math.max(
      MIN_COLUMN_WIDTH,
      Math.round(drag.startWidth + (event.clientX - drag.startX)),
    );
    setColumnWidths((prev) => {
      if (!prev) return prev;
      const next = [...prev];
      next[drag.colIndex] = nextWidth;
      return next;
    });
  }

  function handleColumnResizeEnd(event: PointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
    setResizingColumn(null);
  }

  function nudgeColumn(colIndex: number, delta: number) {
    const snapshot = activeWidths ?? measureColumnWidths();
    const next = [...snapshot];
    next[colIndex] = Math.max(MIN_COLUMN_WIDTH, (next[colIndex] ?? 140) + delta);
    setColumnWidths(next);
  }

  return (
    <div ref={scroller} className="overflow-x-auto rounded-lg border border-ui-border/80 shadow-ui-control">
      <table
        ref={table}
        role="table"
        className={`border-collapse text-left text-sm tabular-nums ${
          activeWidths ? "w-max min-w-full table-fixed" : "w-full"
        } ${stackOnMobile ? "max-sm:block max-sm:w-full" : ""}`}
      >
        {activeWidths ? (
          <colgroup>
            {activeWidths.map((width, index) => (
              <col key={columns[index] ?? index} style={{ width: `${width}px` }} />
            ))}
          </colgroup>
        ) : null}
        <thead role="rowgroup" className={`bg-surface-muted text-xs uppercase text-foreground-secondary ${stackOnMobile ? "max-sm:sr-only" : ""}`}>
          <tr role="row">
            {columns.map((column, colIndex) => (
              <th
                key={column}
                role="columnheader"
                scope="col"
                className="relative select-none whitespace-nowrap px-4 py-3 font-semibold tracking-normal"
              >
                <span className="block truncate pr-2">{column}</span>
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={`${t("resizeColumn")}: ${column}`}
                  tabIndex={0}
                  title={t("resizeColumn")}
                  data-testid={`column-resize-handle-${colIndex}`}
                  onPointerDown={(event) => handleColumnResizeStart(colIndex, event)}
                  onPointerMove={handleColumnResizeMove}
                  onPointerUp={handleColumnResizeEnd}
                  onPointerCancel={handleColumnResizeEnd}
                  onDoubleClick={() => setColumnWidths(null)}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowLeft") {
                      event.preventDefault();
                      nudgeColumn(colIndex, -16);
                    } else if (event.key === "ArrowRight") {
                      event.preventDefault();
                      nudgeColumn(colIndex, 16);
                    } else if (event.key === "Home") {
                      event.preventDefault();
                      setColumnWidths(null);
                    }
                  }}
                  className={`group absolute inset-y-0 right-0 z-10 w-2.5 cursor-col-resize touch-none ${
                    stackOnMobile ? "max-sm:hidden" : ""
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`absolute inset-y-2 right-0.5 rounded-full transition-all ${
                      resizingColumn === colIndex
                        ? "w-1 bg-primary"
                        : "w-0.5 bg-control-border/80 group-hover:w-1 group-hover:bg-primary"
                    }`}
                  />
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className={`divide-y divide-ui-border bg-surface ${stackOnMobile ? "max-sm:block" : ""}`}>
          {rows.map((row, index) => (
            <tr key={index} role="row" className={`transition hover:bg-selected/30 ${stackOnMobile ? "max-sm:grid max-sm:gap-1 max-sm:p-3" : ""}`}>
              {row.map((cell, cellIndex) => (
                <td
                  key={cellIndex}
                  role="cell"
                  className={`text-foreground ${
                    stackOnMobile
                      ? "grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-2 py-1 sm:table-cell sm:px-4 sm:py-3.5"
                      : "px-4 py-3.5"
                  } ${activeWidths ? "overflow-hidden" : ""}`}
                >
                  {stackOnMobile ? <><span aria-hidden="true" className="text-xs font-semibold text-foreground-secondary sm:hidden">{columns[cellIndex]}</span><div className="min-w-0 wrap-anywhere">{cell}</div></> : cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Badge({
  children,
  tone = "slate",
}: {
  children: React.ReactNode;
  tone?: "emerald" | "blue" | "amber" | "rose" | "slate";
}) {
  const tones = {
    emerald: "bg-success-surface text-success ring-1 ring-emerald-200 dark:ring-emerald-900",
    blue: "bg-sky-100 text-sky-700 ring-1 ring-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:ring-sky-900",
    amber: "bg-warning-surface text-warning ring-1 ring-amber-200 dark:ring-amber-900",
    rose: "bg-danger-surface text-danger ring-1 ring-rose-200 dark:ring-rose-900",
    slate: "bg-surface-muted text-foreground-secondary ring-1 ring-ui-border",
  };

  return (
    <span className={`inline-flex whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold ${tones[tone]}`}>
      {children}
    </span>
  );
}

export function PaginationBar({
  page,
  hasPrevious,
  hasNext,
  onPrevious,
  onNext,
  ariaLabel,
}: {
  page: number;
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  ariaLabel: string;
}) {
  const { t } = usePreferences();
  const buttonClass =
    "inline-flex min-h-10 items-center justify-center rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-foreground shadow-ui-control transition hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <nav aria-label={ariaLabel} className="mt-4 flex flex-wrap items-center justify-between gap-2">
      <button type="button" disabled={!hasPrevious} onClick={onPrevious} className={buttonClass}>
        {t("previousPage")}
      </button>
      <span role="status" className="text-sm font-semibold text-foreground-secondary tabular-nums">
        {t("pageLabel")} {page}
      </span>
      <button type="button" disabled={!hasNext} onClick={onNext} className={buttonClass}>
        {t("nextPage")}
      </button>
    </nav>
  );
}

export function Field({
  label,
  placeholder,
  value,
  onChange,
  disabled,
  required,
  minLength,
  min,
  step,
  type = "text",
}: {
  label: string;
  placeholder?: string;
  value?: string;
  onChange?: (event: React.ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
  required?: boolean;
  minLength?: number;
  min?: string;
  step?: string;
  type?: string;
}) {
  return (
    <label className="block text-sm font-semibold text-foreground-secondary">
      {label}
      <input
        type={type}
        value={value}
        onChange={onChange}
        disabled={disabled}
        required={required}
        minLength={minLength}
        min={min}
        step={step}
        placeholder={placeholder}
        className="mt-2 h-11 w-full rounded-lg border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field outline-none transition placeholder:text-foreground-muted focus:border-primary focus:ring-4 focus:ring-primary/20 disabled:cursor-not-allowed disabled:bg-surface-muted disabled:shadow-none"
      />
    </label>
  );
}

export function EmptyState({
  title,
  description,
  action,
  tone = "neutral",
}: {
  title: string;
  description: React.ReactNode;
  action?: React.ReactNode;
  tone?: "neutral" | "danger";
}) {
  const panelColors = tone === "danger" ? "border-danger/30 bg-danger-surface" : "border-ui-border bg-surface-muted";
  const titleColor = tone === "danger" ? "text-danger" : "text-foreground";

  return (
    <div className={`flex min-h-48 flex-col items-center justify-center rounded-lg border border-dashed px-6 py-8 text-center ${panelColors}`}>
      <div className={`text-sm font-bold ${titleColor}`}>{title}</div>
      <div className="mt-2 max-w-md text-sm leading-6 text-foreground-secondary">
        {description}
      </div>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function LoadingRows() {
  return (
    <div className="space-y-3">
      {[0, 1, 2, 3].map((item) => (
        <div
          key={item}
          className="grid grid-cols-5 gap-3 rounded-lg border border-ui-border bg-surface p-4"
        >
          <div className="h-4 rounded bg-placeholder" />
          <div className="h-4 rounded bg-placeholder" />
          <div className="h-4 rounded bg-placeholder" />
          <div className="h-4 rounded bg-placeholder" />
          <div className="h-4 rounded bg-placeholder" />
        </div>
      ))}
    </div>
  );
}

export function ErrorState({
  title,
  description,
  actionLabel,
  onRetry,
}: {
  title: string;
  description: React.ReactNode;
  actionLabel: string;
  onRetry?: () => void;
}) {
  return (
    <EmptyState
      title={title}
      description={description}
      tone="danger"
      action={
        onRetry ? (
          <button
            onClick={onRetry}
            className="ui-primary-depth min-h-11 rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground transition enabled:hover:bg-primary-hover"
          >
            {actionLabel}
          </button>
        ) : null
      }
    />
  );
}
