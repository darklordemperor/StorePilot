"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { DetailsSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { DataTable, PageAction, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ResourceState } from "@/components/resource-state";
import { api, ApiError, type StockCountDetail } from "@/lib/api";
import { formatDateTime } from "@/lib/dashboard-data";
import { canManage } from "@/lib/roles";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import {
  countField,
  countSecondaryButton,
  StockCountStatus,
  useStockCountResourceLabels,
} from "./stock-count-ui";

export function StockCountPanel({
  id,
  initial,
  close,
  onChanged,
}: {
  id: string;
  initial?: StockCountDetail;
  close: () => void;
  onChanged: () => void;
}) {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const labels = useStockCountResourceLabels();
  const panel = useRef<HTMLDivElement>(null);
  const query = useCallback((token: string) => api.stockCount(token, id), [id]);
  const resource = useApiResource(query);
  const [latest, setLatest] = useState<StockCountDetail | null>(null);
  const [justSubmitted, setJustSubmitted] = useState(false);
  const count = latest ?? resource.data ?? initial;

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }, []);

  function update(updated: StockCountDetail, submitted = false) {
    setLatest(updated);
    setJustSubmitted(submitted);
    clearResourceCache("/stock-counts");
    if (updated.status === "RECONCILED") clearResourceCache("/inventory-stock", "/stock-movements");
    onChanged();
  }

  return (
    <div ref={panel} tabIndex={-1} aria-label={t("stockCountDetails")}>
      <Section
        title={t("stockCountDetails")}
        aside={
          <button type="button" className={countSecondaryButton} onClick={close}>
            {t("close")}
          </button>
        }
      >
        <ResourceState
          skeleton={<DetailsSkeleton />}
          {...labels}
          isLoading={!count && resource.isLoading}
          error={count ? null : resource.error}
          isEmpty={!count}
          onRetry={resource.reload}
        >
          {count ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold">{count.branch.name}</h3>
                  <p className="text-sm text-foreground-secondary" title={count.id}>
                    {t("stockCountReference")} <code>{count.id.slice(0, 8)}</code>
                  </p>
                </div>
                <StockCountStatus status={count.status} />
              </div>
              <dl className="flex flex-wrap gap-x-6 gap-y-2 border-y border-ui-border py-3 text-sm">
                <Actor label={t("stockCountOpenedBy")} user={count.openedBy} date={count.createdAt} />
                {count.submittedAt ? (
                  <Actor
                    label={t("stockCountSubmittedBy")}
                    user={count.submittedBy}
                    date={count.submittedAt}
                  />
                ) : null}
                {count.reviewedAt ? (
                  <Actor label={t("stockCountReviewedBy")} user={count.reviewedBy} date={count.reviewedAt} />
                ) : null}
              </dl>
              {justSubmitted ? (
                <p role="status" className="text-sm font-semibold text-success">
                  {t("stockCountSubmitted")}
                </p>
              ) : null}
              {count.status === "COUNTING" ? (
                <CountQuantities count={count} onSaved={(result) => update(result, true)} />
              ) : (
                <>
                  <DataTable
                    stackOnMobile
                    columns={[
                      t("product"),
                      t("stockCountExpected"),
                      t("stockCountCounted"),
                      t("stockCountVariance"),
                    ]}
                    rows={count.items.map((line) => [
                      <ProductLabel key="product" product={line.product} />,
                      line.expected,
                      line.counted ?? "—",
                      <span
                        key="difference"
                        className={line.variance ? "font-bold text-warning" : "text-foreground-secondary"}
                      >
                        {line.variance === null
                          ? "—"
                          : line.variance > 0
                            ? `+${line.variance}`
                            : line.variance}
                      </span>,
                    ])}
                  />
                  {count.status === "PENDING_REVIEW" && canManage(auth?.user.role) ? (
                    <CountReview count={count} onSaved={update} />
                  ) : null}
                  {count.reviewReason ? (
                    <div className="rounded-md border border-ui-border bg-surface-muted p-3 text-sm">
                      <p className="font-bold">{t("stockCountReviewReason")}</p>
                      <p className="mt-1 whitespace-pre-wrap wrap-anywhere text-foreground-secondary">
                        {count.reviewReason}
                      </p>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          ) : null}
        </ResourceState>
      </Section>
    </div>
  );
}

function Actor({ label, user, date }: { label: string; user: StockCountDetail["openedBy"]; date: string }) {
  return (
    <div className="min-w-0">
      <dt className="font-semibold">{label}</dt>
      <dd className="wrap-anywhere text-foreground-secondary">
        {user?.name || user?.email || "—"} · {formatDateTime(date)}
      </dd>
    </div>
  );
}

function ProductLabel({ product }: { product: StockCountDetail["items"][number]["product"] }) {
  return (
    <div>
      <strong>{product.name}</strong>
      <p className="text-xs text-foreground-secondary">{product.sku}</p>
    </div>
  );
}

function CountQuantities({
  count,
  onSaved,
}: {
  count: StockCountDetail;
  onSaved: (count: StockCountDetail) => void;
}) {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth || pending) return;
    const values = new FormData(event.currentTarget);
    const items = count.items.map(({ productId }) => ({
      productId,
      counted: Number(values.get(productId) ?? Number.NaN),
    }));
    setPending(true);
    setError(null);
    try {
      onSaved(await api.submitStockCount(auth.accessToken, count.id, items));
    } catch (failure) {
      setError(failure instanceof Error ? failure : new Error(t("requestFailed")));
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" aria-busy={pending}>
      <p className="text-sm text-foreground-secondary">{t("stockCountEnterQuantity")}</p>
      <fieldset disabled={pending} className="min-w-0">
        <DataTable
          stackOnMobile
          columns={[t("product"), t("stockCountCounted")]}
          rows={count.items.map(({ productId, product }) => [
            <ProductLabel key="product" product={product} />,
            <input
              key="quantity"
              className={`${countField} mt-0 sm:max-w-32`}
              aria-label={`${t("stockCountCounted")} ${product.name} ${product.sku}`}
              type="number"
              name={productId}
              min="0"
              max="2147483647"
              step="1"
              required
            />,
          ])}
        />
      </fieldset>
      <RequestErrorNotice error={error} />
      <PageAction type="submit" disabled={pending}>
        {t(pending ? "loading" : "stockCountSubmit")}
      </PageAction>
    </form>
  );
}

function CountReview({
  count,
  onSaved,
}: {
  count: StockCountDetail;
  onSaved: (count: StockCountDetail) => void;
}) {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const stale = error instanceof ApiError && error.code === "STALE_STOCK_COUNT";

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth || pending) return;
    const fields = new FormData(event.currentTarget);
    const decision = fields.get("decision");
    const reason = String(fields.get("reason") ?? "").trim();
    if (decision !== "RECONCILE" && decision !== "RECOUNT") return;
    if (!reason) {
      setError(new Error(t("stockCountReviewReasonRequired")));
      return;
    }
    setPending(true);
    setError(null);
    try {
      onSaved(await api.reviewStockCount(auth.accessToken, count.id, decision, reason));
    } catch (failure) {
      setError(failure instanceof Error ? failure : new Error(t("requestFailed")));
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      onSubmit={review}
      className="space-y-4 rounded-lg border border-ui-border bg-surface-muted p-4"
      aria-busy={pending}
    >
      <fieldset disabled={pending} className="min-w-0 space-y-3">
        <legend className="mb-2 text-sm font-bold">{t("stockCountReview")}</legend>
        <div className="flex flex-wrap gap-2">
          <label className="inline-flex min-h-11 items-center gap-2 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold">
            <input type="radio" name="decision" value="RECONCILE" className="accent-primary" required />{" "}
            {t("stockCountReconcile")}
          </label>
          <label className="inline-flex min-h-11 items-center gap-2 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold">
            <input type="radio" name="decision" value="RECOUNT" className="accent-primary" required />{" "}
            {t("stockCountRequestRecount")}
          </label>
        </div>
        <label className="block text-sm font-semibold">
          {t("stockCountReviewReason")}
          <textarea className={`${countField} py-2`} rows={3} name="reason" maxLength={500} required />
        </label>
      </fieldset>
      <RequestErrorNotice error={error} message={stale ? t("stockCountStale") : undefined} />
      <PageAction type="submit" disabled={pending}>
        {t(pending ? "loading" : "stockCountSaveReview")}
      </PageAction>
    </form>
  );
}
