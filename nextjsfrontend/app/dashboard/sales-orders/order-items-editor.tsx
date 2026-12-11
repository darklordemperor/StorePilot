"use client";

import { Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import type { Product } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import { maxOrderQuantity, type OrderLine, type priceOrderLines } from "./order-line-data";

export const orderFieldClass = "mt-1 h-11 w-full min-w-0 rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field";
export const orderSecondaryButton = "inline-flex min-h-11 items-center gap-2 rounded-md border border-control-border bg-surface px-3 text-sm font-semibold text-primary shadow-ui-control enabled:hover:bg-surface-muted disabled:opacity-50";

export function OrderItemsEditor({ lines, products, onChange, canRemoveSaved = true, focusFirst = false, headingId }: {
  lines: ReturnType<typeof priceOrderLines>;
  products: Product[];
  onChange: (lines: OrderLine[]) => void;
  canRemoveSaved?: boolean;
  focusFirst?: boolean;
  headingId?: string;
}) {
  const { t } = usePreferences();
  const stockId = useId();
  const firstField = useRef<HTMLInputElement | HTMLSelectElement | null>(null);
  const lineToFocus = useRef<string | null>(null);
  const nextKey = useRef(1);
  const raw = lines.map(({ line }) => line);
  const selectedProducts = new Set(raw.map((line) => line.productId));
  const canAdd = raw.every((line) => line.productId) && products.some((product) => !selectedProducts.has(product.id));

  useEffect(() => { if (focusFirst) firstField.current?.focus(); }, [focusFirst]);

  function registerField(key: string, index: number, field: HTMLInputElement | HTMLSelectElement | null) {
    if (index === 0) firstField.current = field;
    if (field && lineToFocus.current === key) {
      lineToFocus.current = null;
      field.focus();
    }
  }

  function updateLine(key: string, change: Partial<Pick<OrderLine, "productId" | "quantity">>) {
    onChange(raw.map((line) => line.key === key ? { ...line, ...change } : line));
  }

  return (
    <div className="space-y-3">
      <h3 id={headingId} className="text-sm font-bold text-foreground">{t("orderItems")}</h3>
      {lines.map(({ line, unitPrice, cents, available, insufficient }, index) => (
        <fieldset key={line.key} className="min-w-0 rounded-lg border border-ui-border bg-surface-muted p-3">
          <legend className="px-1 text-xs font-semibold text-foreground-secondary">{t("orderItem")} {index + 1}</legend>
          {line.savedItem ? (
            <p className="wrap-anywhere text-sm font-semibold text-foreground">{line.savedItem.product?.name ?? line.productId}</p>
          ) : (
            <label className="block text-sm font-semibold text-foreground-secondary">
              {t("product")}
              <select ref={(field) => registerField(line.key, index, field)} required value={line.productId} onChange={(event) => updateLine(line.key, { productId: event.target.value })} className={orderFieldClass}>
                <option value="">{t("selectProduct")}</option>
                {products.map((product) => <option key={product.id} value={product.id} disabled={product.id !== line.productId && selectedProducts.has(product.id)}>{product.name}</option>)}
              </select>
            </label>
          )}
          <div className="mt-3 grid grid-cols-2 items-end gap-3">
            <label className="block min-w-0 text-sm font-semibold text-foreground-secondary">
              {t("quantity")}
              <input ref={line.savedItem ? (field) => registerField(line.key, index, field) : undefined} required type="number" min="1" max={maxOrderQuantity} step="1" value={line.quantity} aria-describedby={available === undefined ? undefined : `${stockId}-${index}`} aria-invalid={insufficient || undefined} onChange={(event) => updateLine(line.key, { quantity: event.target.value })} className={orderFieldClass} />
            </label>
            <div className="min-w-0 text-right text-xs text-foreground-secondary">
              <p>{t("lineTotal")}</p>
              <p className="wrap-anywhere text-sm font-bold tabular-nums text-foreground">{formatCurrency(cents / 100)}</p>
              {unitPrice !== undefined ? <p className="mt-1 wrap-anywhere">{t("unitPrice")} {formatCurrency(unitPrice)}</p> : null}
            </div>
          </div>
          {available !== undefined ? <p id={`${stockId}-${index}`} className={`mt-2 text-xs ${insufficient ? "font-semibold text-danger" : "text-foreground-secondary"}`}>{t(insufficient ? "notEnoughStock" : "availableStock")} {available}</p> : null}
          {raw.length > 1 && (canRemoveSaved || !line.savedItem) ? (
            <button type="button" onClick={() => {
              lineToFocus.current = (raw[index + 1] ?? raw[index - 1]).key;
              onChange(raw.filter((item) => item.key !== line.key));
            }} aria-label={`${t("removeOrderItem")} ${index + 1}`} className="mt-1 inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs font-semibold text-danger hover:bg-danger-surface">
              <Trash2 size={14} aria-hidden="true" /> {t("removeOrderItem")}
            </button>
          ) : null}
        </fieldset>
      ))}
      <button type="button" disabled={!canAdd} onClick={() => {
        const key = `new-${nextKey.current++}`;
        lineToFocus.current = key;
        onChange([...raw, { key, productId: "", quantity: "1" }]);
      }} className={orderSecondaryButton}>
        <Plus size={16} aria-hidden="true" /> {t("addOrderItem")}
      </button>
      <dl className="flex flex-wrap items-baseline justify-between gap-2 rounded-md bg-surface-muted p-3">
        <dt className="text-sm font-semibold text-foreground-secondary">{t("total")}</dt>
        <dd className="wrap-anywhere text-lg font-bold tabular-nums text-foreground">{formatCurrency(lines.reduce((total, line) => total + line.cents, 0) / 100)}</dd>
      </dl>
    </div>
  );
}
