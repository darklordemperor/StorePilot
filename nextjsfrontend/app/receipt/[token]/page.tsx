"use client";

import { use, useEffect, useState } from "react";
import { Code39Barcode } from "@/components/code39-barcode";
import { LoadingState, ReceiptSkeleton } from "@/components/skeleton";
import { api, ApiError, type PublicReceiptResponse } from "@/lib/api";

export default function PublicReceiptPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [receipt, setReceipt] = useState<PublicReceiptResponse | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api
      .publicReceipt(token)
      .then((data) => {
        if (active) setReceipt(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiError ? err.message : "Receipt not found");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  if (loading) {
    return (
      <main className="mx-auto max-w-md px-4 py-8">
        <LoadingState><ReceiptSkeleton /></LoadingState>
      </main>
    );
  }

  if (error || !receipt) {
    return (
      <main className="mx-auto max-w-md px-4 py-12 text-center">
        <h1 className="text-lg font-bold text-foreground">Digital Receipt Unavailable</h1>
        <p className="mt-2 text-sm text-foreground-secondary">{error || "Receipt not found"}</p>
      </main>
    );
  }

  const fmt = (val: string | number) => `${Number(val).toFixed(2)} ${receipt.store.currency}`;

  return (
    <main className="mx-auto max-w-md px-4 py-8">
      <article className="rounded-xl border border-ui-border bg-surface p-6 shadow-sm">
        <header className="border-b border-ui-border pb-4 text-center">
          <h1 className="text-lg font-bold text-foreground">{receipt.store.name}</h1>
          <p className="text-xs text-foreground-secondary">{receipt.branch.name}</p>
          {receipt.branch.address ? (
            <p className="text-xs text-foreground-secondary">{receipt.branch.address}</p>
          ) : null}
          <p className="mt-2 font-mono text-sm font-semibold text-foreground">{receipt.orderNumber}</p>
          <p className="text-xs text-foreground-secondary">
            {new Date(receipt.createdAt).toLocaleString()} · {receipt.status}
          </p>
        </header>

        <ul className="divide-y divide-ui-border py-3 text-sm">
          {receipt.items.map((item, idx) => (
            <li key={`${item.product.sku}-${idx}`} className="flex items-start justify-between gap-3 py-2">
              <div className="min-w-0">
                <div className="font-medium text-foreground">{item.product.name}</div>
                <div className="text-xs text-foreground-secondary">
                  {item.quantity} × {fmt(item.unitPrice)}
                </div>
              </div>
              <span className="shrink-0 font-semibold text-foreground">{fmt(item.lineTotal)}</span>
            </li>
          ))}
        </ul>

        <dl className="space-y-1 border-t border-ui-border pt-3 text-sm">
          <div className="flex justify-between text-foreground-secondary">
            <dt>Subtotal</dt>
            <dd>{fmt(receipt.subtotal)}</dd>
          </div>
          {Number(receipt.discountAmount) > 0 ? (
            <div className="flex justify-between text-foreground-secondary">
              <dt>Discount</dt>
              <dd>-{fmt(receipt.discountAmount)}</dd>
            </div>
          ) : null}
          {Number(receipt.taxAmount) > 0 ? (
            <div className="flex justify-between text-foreground-secondary">
              <dt>Tax</dt>
              <dd>{fmt(receipt.taxAmount)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between pt-2 text-base font-bold text-foreground">
            <dt>Total ({receipt.paymentMethod})</dt>
            <dd>{fmt(receipt.totalAmount)}</dd>
          </div>
        </dl>

        <div className="mt-5 flex justify-center border-t border-ui-border pt-4">
          <Code39Barcode value={receipt.orderNumber} label={receipt.orderNumber} />
        </div>
      </article>
    </main>
  );
}
