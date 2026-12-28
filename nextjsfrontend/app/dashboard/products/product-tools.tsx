import { ImageIcon } from "lucide-react";
import { FormEvent, useCallback, useState } from "react";
import { Field, Section } from "@/components/dashboard-ui";
import { usePreferences } from "@/components/app-preferences-provider";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError, resolveProductImageUrl } from "@/lib/api";
import type { Category } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import { useApiResource } from "@/lib/use-api-resource";

export function ProductPriceHistoryBox({ productId }: { productId: string }) {
  const { t } = usePreferences();
  const load = useCallback((token: string) => api.productPriceHistory(token, productId), [productId]);
  const { data } = useApiResource(load);
  if (!data?.length) return null;
  return (
    <div className="mt-5 border-t border-ui-border pt-4">
      <h3 className="text-xs font-bold uppercase tracking-wider text-foreground-secondary">
        {t("priceHistoryTitle")}
      </h3>
      <ul className="mt-2 space-y-2 text-xs">
        {data.slice(0, 6).map((entry) => (
          <li key={entry.id} className="rounded-md border border-ui-border/70 bg-surface-muted/50 px-2.5 py-1.5">
            <div className="font-semibold text-foreground">
              {formatCurrency(entry.oldPrice)} → {formatCurrency(entry.newPrice)} · Cost {formatCurrency(entry.oldCost)} → {formatCurrency(entry.newCost)}
            </div>
            <div className="text-foreground-secondary">
              {entry.reason || "Update"} · {new Date(entry.createdAt).toLocaleDateString()}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BulkPriceAdjustmentCard({
  accessToken,
  storeId,
  categories,
  onUpdated,
}: {
  accessToken: string;
  storeId: string;
  categories: Category[];
  onUpdated: () => void;
}) {
  const { t } = usePreferences();
  const [categoryId, setCategoryId] = useState("");
  const [mode, setMode] = useState<"PERCENTAGE" | "FIXED">("PERCENTAGE");
  const [delta, setDelta] = useState("5");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | string>("");
  const [result, setResult] = useState<string>("");

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const numericDelta = Number(delta);
    if (!Number.isFinite(numericDelta) || numericDelta === 0 || reason.trim().length < 2) return;
    setBusy(true);
    setError("");
    setResult("");
    try {
      const res = await api.bulkUpdateProductPrice(accessToken, {
        storeId,
        categoryId: categoryId || undefined,
        mode,
        delta: numericDelta,
        reason: reason.trim(),
      });
      setResult(`${t("bulkPriceUpdated")}: ${res.updatedCount}`);
      setReason("");
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title={t("bulkPriceTitle")}>
      <form onSubmit={handleSubmit} className="grid gap-3 md:grid-cols-[180px_130px_130px_1fr_auto] md:items-end">
        <label className="block text-sm font-semibold">
          {t("category")}
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="mt-1 h-10 w-full rounded-md border border-control-border bg-surface px-2.5 text-sm text-foreground"
          >
            <option value="">{t("allCategories")}</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>{cat.name}</option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-semibold">
          Mode
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as "PERCENTAGE" | "FIXED")}
            className="mt-1 h-10 w-full rounded-md border border-control-border bg-surface px-2.5 text-sm text-foreground"
          >
            <option value="PERCENTAGE">%</option>
            <option value="FIXED">+/-</option>
          </select>
        </label>
        <Field
          label={mode === "PERCENTAGE" ? "Delta (%)" : "Delta"}
          type="number"
          step="0.01"
          value={delta}
          onChange={(e) => setDelta(e.target.value)}
          required
        />
        <Field
          label={t("priceChangeReason")}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
        />
        <button
          type="submit"
          disabled={busy || reason.trim().length < 2}
          className="ui-primary-depth h-10 rounded-md bg-primary px-4 text-sm font-bold text-primary-foreground enabled:hover:bg-primary-hover disabled:opacity-60"
        >
          {busy ? t("loading") : t("bulkPriceApply")}
        </button>
      </form>
      <RequestErrorNotice error={error} className="mt-3" />
      {result ? (
        <p role="status" className="mt-3 rounded-md bg-success-surface px-3 py-2 text-sm font-medium text-success">
          {result}
        </p>
      ) : null}
    </Section>
  );
}

export function ProductThumbnail({ name, url }: { name: string; url: string }) {
  const { t } = usePreferences();
  const [requested, setRequested] = useState(false);
  const src = resolveProductImageUrl(url) ?? url;
  const managed = /-[a-f0-9-]{36}-detail\.webp$/.test(src);
  if (!managed && !requested) {
    return <button type="button" className="grid h-8 w-8 shrink-0 place-items-center rounded border border-ui-border" aria-label={t("loadProductImage") + " " + name} onClick={() => setRequested(true)}>
      <ImageIcon size={16} aria-hidden="true" />
    </button>;
  }
  const thumb = managed ? src.replace(/detail\.webp$/, "thumb.webp") : src;
  const card = src.replace(/detail\.webp$/, "card.webp");
  // Uploaded variants are already resized. Never proxy arbitrary vendor URLs.
  // eslint-disable-next-line @next/next/no-img-element
  return <img key={src} src={thumb} srcSet={managed ? `${thumb} 64w, ${card} 320w` : undefined}
    sizes={managed ? "32px" : undefined} width={32} height={32} loading="lazy" decoding="async" alt={name}
    onError={({ currentTarget }) => {
      if (managed && currentTarget.srcset) {
        currentTarget.removeAttribute("srcset");
        currentTarget.src = card;
      } else currentTarget.hidden = true;
    }}
    className="h-8 w-8 shrink-0 rounded border border-ui-border object-cover" />;
}
