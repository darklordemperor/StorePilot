"use client";

import { Plus, Trash2 } from "lucide-react";
import { type FormEvent, useCallback, useState } from "react";
import { LoadingState, TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { Badge, DataTable, Field, PageAction, Section } from "@/components/dashboard-ui";
import { Pager } from "@/components/pager";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { useStoreContext } from "@/components/store-context-provider";
import { api, ApiError } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import { clearResourceCache } from "@/lib/use-api-resource";
import { useDebounced } from "@/lib/use-debounced";
import { usePagedList } from "@/lib/use-paged-list";

export function PromoCodesPanel() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const { activeStoreId, stores } = useStoreContext();
  const storeId = activeStoreId || stores[0]?.id || "";
  const isOwner = auth?.user.role === "OWNER";

  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const load = useCallback(
    (token: string, { limit, offset }: { limit: number; offset: number }) =>
      api.promoCodes(token, { storeId: storeId || undefined, search: term || undefined, limit: limit + 1, offset }),
    [storeId, term],
  );
  const resource = usePagedList(load);
  const codes = resource.items;

  const [code, setCode] = useState("");
  const [type, setType] = useState<"PERCENTAGE" | "FIXED">("PERCENTAGE");
  const [value, setValue] = useState("10");
  const [minOrderAmount, setMinOrderAmount] = useState("0");
  const [maxUses, setMaxUses] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | string>("");

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (!auth?.accessToken || !storeId || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.createPromoCode(auth.accessToken, {
        storeId,
        code: code.trim().toUpperCase(),
        type,
        value: Number(value),
        minOrderAmount: Number(minOrderAmount) || 0,
        maxUses: maxUses.trim() ? Number(maxUses) : undefined,
        description: description.trim() || undefined,
      });
      setCode("");
      setValue("10");
      setMinOrderAmount("0");
      setMaxUses("");
      setDescription("");
      setSearch("");
      resource.setPage(0);
      clearResourceCache("/promo-codes");
      resource.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggle(id: string, isActive: boolean) {
    if (!auth?.accessToken || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.updatePromoCode(auth.accessToken, id, { isActive: !isActive });
      clearResourceCache("/promo-codes");
      resource.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    if (!auth?.accessToken || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.deletePromoCode(auth.accessToken, id);
      clearResourceCache("/promo-codes");
      resource.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title={t("promoCodesTitle")}>
      <div className="space-y-4">
        <RequestErrorNotice error={error || resource.error} />
        {storeId ? (
          <form onSubmit={handleCreate} className="grid gap-3 md:grid-cols-6 md:items-end">
            <Field label={t("code")} required placeholder="SAVE10" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
            <label className="block text-sm font-semibold">
              {t("discountType")}
              <select
                value={type}
                onChange={(e) => setType(e.target.value as "PERCENTAGE" | "FIXED")}
                className="mt-1 h-10 w-full rounded-md border border-control-border bg-surface px-2.5 text-sm text-foreground"
              >
                <option value="PERCENTAGE">%</option>
                <option value="FIXED">{t("fixedAmount")}</option>
              </select>
            </label>
            <Field label={t("value")} type="number" step="0.01" min="0.01" required value={value} onChange={(e) => setValue(e.target.value)} />
            <Field label={t("minOrderAmount")} type="number" step="0.01" min="0" value={minOrderAmount} onChange={(e) => setMinOrderAmount(e.target.value)} />
            <Field label={t("maxUses")} type="number" step="1" min="1" placeholder="∞" value={maxUses} onChange={(e) => setMaxUses(e.target.value)} />
            <PageAction type="submit" disabled={busy || !code.trim()}>
              <Plus size={14} aria-hidden="true" /> {t("createPromoCode")}
            </PageAction>
          </form>
        ) : null}
        <div className="max-w-sm">
          <Field type="search" label={t("searchPromoCodes")} placeholder={t("searchPromoCodesPlaceholder")} value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        {!resource.isLoading && !codes.length && term ? <p role="status" className="text-sm text-foreground-secondary">{t("noMatches")}</p> : null}
        {resource.isLoading && !codes.length ? <LoadingState><TableSkeleton columns={6} rows={3} /></LoadingState> : null}
        {codes.length > 0 ? (
          <DataTable
            columns={[t("code"), t("value"), t("minOrderAmount"), t("maxUses"), t("status"), t("actions")]}
            rows={codes.map((promo) => [
              <div key="code">
                <span className="font-mono font-bold text-foreground">{promo.code}</span>
                {promo.description ? <div className="text-xs text-foreground-secondary">{promo.description}</div> : null}
              </div>,
              promo.type === "PERCENTAGE" ? `${promo.value}%` : formatCurrency(promo.value),
              formatCurrency(promo.minOrderAmount),
              `${promo.usedCount} / ${promo.maxUses ?? "∞"}`,
              <Badge key="st" tone={promo.isActive ? "emerald" : "slate"}>{promo.isActive ? t("active") : t("inactive")}</Badge>,
              <div key="act" className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleToggle(promo.id, promo.isActive)}
                  className="rounded-md border border-ui-border bg-surface px-2.5 py-1 text-xs font-semibold text-foreground-secondary hover:bg-surface-muted disabled:opacity-50"
                >
                  {promo.isActive ? t("deactivate") : t("activate")}
                </button>
                {isOwner ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDelete(promo.id)}
                    aria-label={t("delete")}
                    className="inline-flex items-center rounded-md border border-rose-200 px-2 py-1 text-xs font-semibold text-danger hover:bg-danger-surface disabled:opacity-50 dark:border-rose-900"
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                ) : null}
              </div>,
            ])}
          />
        ) : null}
        <Pager label={t("promoCodesTitle")} page={resource.page} hasMore={resource.hasMore} isLoading={resource.isLoading} onChange={resource.setPage} />
      </div>
    </Section>
  );
}
