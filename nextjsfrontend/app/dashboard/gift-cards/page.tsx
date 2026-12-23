"use client";

import { Gift, Plus } from "lucide-react";
import { type FormEvent, useCallback, useState } from "react";
import { TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard-shell";
import { Badge, DataTable, Field, PageAction, Section } from "@/components/dashboard-ui";
import { Pager } from "@/components/pager";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ResourceState } from "@/components/resource-state";
import { useStoreContext } from "@/components/store-context-provider";
import { api, ApiError } from "@/lib/api";
import { formatCurrency, formatDateTime } from "@/lib/dashboard-data";
import { canManage } from "@/lib/roles";
import { clearResourceCache } from "@/lib/use-api-resource";
import { useDebounced } from "@/lib/use-debounced";
import { usePagedList } from "@/lib/use-paged-list";

export default function GiftCardsPage() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const { activeStoreId } = useStoreContext();
  const canEdit = canManage(auth?.user.role);

  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const loadCards = useCallback(
    (token: string, { limit, offset }: { limit: number; offset: number }) =>
      api.giftCards(token, { storeId: activeStoreId || undefined, search: term || undefined, limit: limit + 1, offset }),
    [activeStoreId, term],
  );
  const cards = usePagedList(loadCards);
  const rows = cards.items;

  const [code, setCode] = useState("");
  const [initialBalance, setInitialBalance] = useState("50");
  const [topUpAmounts, setTopUpAmounts] = useState<Record<string, string>>({});
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<ApiError | string>("");

  async function handleIssue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || !activeStoreId || saving) return;
    setSaving(true);
    setActionError("");
    try {
      await api.createGiftCard(auth.accessToken, {
        storeId: activeStoreId,
        code: code.trim().toUpperCase(),
        initialBalance: Number(initialBalance),
      });
      setCode("");
      setInitialBalance("50");
      setSearch("");
      cards.setPage(0);
      clearResourceCache("/gift-cards");
      cards.reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function handleTopUp(id: string) {
    if (!auth?.accessToken || saving) return;
    const amount = Number(topUpAmounts[id] ?? "25");
    if (!Number.isFinite(amount) || amount <= 0) return;
    setSaving(true);
    setActionError("");
    try {
      await api.topUpGiftCard(auth.accessToken, id, { amount, note: "Gift card top-up" });
      clearResourceCache("/gift-cards");
      cards.reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStatus(id: string, isActive: boolean) {
    if (!auth?.accessToken || saving) return;
    setSaving(true);
    setActionError("");
    try {
      await api.setGiftCardStatus(auth.accessToken, id, !isActive);
      clearResourceCache("/gift-cards");
      cards.reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setSaving(false);
    }
  }

  const selectedCard = rows.find((c) => c.id === selectedCardId) ?? null;

  return (
    <DashboardShell title={t("giftCards")} description={t("giftCardsDescription")}>
      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <Section title={t("giftCards")}>
          <div className="mb-4 max-w-sm">
            <Field type="search" label={t("searchGiftCards")} placeholder={t("searchGiftCardsPlaceholder")} value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          <RequestErrorNotice error={actionError} />
          <ResourceState
            skeleton={<TableSkeleton columns={5} stackOnMobile />}
            isLoading={cards.isLoading}
            error={cards.error}
            isEmpty={!rows.length}
            emptyTitle={term ? t("noMatches") : t("empty")}
            emptyDescription={term ? t("typeToNarrow") : t("emptyDescription")}
            forbiddenTitle={t("forbidden")}
            forbiddenDescription={t("forbiddenDescription")}
            errorTitle={t("requestFailed")}
            retryLabel={t("retry")}
            onRetry={cards.reload}
          >
            <DataTable
              stackOnMobile
              columns={[t("code"), t("giftCardBalance"), t("status"), t("time"), ...(canEdit ? [t("actions")] : [])]}
              rows={rows.map((card) => [
                <button
                  key="code"
                  type="button"
                  onClick={() => setSelectedCardId((cur) => (cur === card.id ? null : card.id))}
                  className="font-mono font-bold text-primary hover:underline"
                >
                  {card.code}
                </button>,
                <span key="bal" className="font-semibold tabular-nums">
                  {formatCurrency(card.balance)} / {formatCurrency(card.initialBalance)}
                </span>,
                <Badge key="st" tone={card.isActive ? "emerald" : "slate"}>{card.isActive ? t("active") : t("inactive")}</Badge>,
                formatDateTime(card.createdAt),
                ...(canEdit
                  ? [
                      <div key="topup" className="flex flex-wrap items-center gap-1.5">
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          aria-label={`${t("topUpGiftCard")} ${card.code}`}
                          value={topUpAmounts[card.id] ?? "25"}
                          onChange={(e) =>
                            setTopUpAmounts((current) => ({ ...current, [card.id]: e.target.value }))
                          }
                          className="h-9 w-20 rounded-md border border-control-border bg-surface px-2 text-xs text-foreground"
                        />
                        <button
                          type="button"
                          disabled={saving || !card.isActive}
                          onClick={() => handleTopUp(card.id)}
                          className="inline-flex min-h-9 items-center gap-1 rounded-md border border-control-border bg-surface px-2.5 text-xs font-semibold text-primary hover:bg-surface-muted disabled:opacity-50"
                        >
                          <Gift size={14} aria-hidden="true" /> {t("topUpGiftCard")}
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleToggleStatus(card.id, card.isActive)}
                          className="inline-flex min-h-9 items-center rounded-md border border-ui-border bg-surface px-2.5 text-xs font-semibold text-foreground-secondary hover:bg-surface-muted disabled:opacity-50"
                        >
                          {card.isActive ? t("deactivate") : t("activate")}
                        </button>
                      </div>,
                    ]
                  : []),
              ])}
            />
          </ResourceState>
          <Pager label={t("giftCards")} page={cards.page} hasMore={cards.hasMore} isLoading={cards.isLoading} onChange={cards.setPage} />
          {selectedCard ? (
            <div className="mt-5 border-t border-ui-border pt-4">
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-foreground-secondary">
                {t("giftCardHistory")} — <span className="font-mono text-foreground">{selectedCard.code}</span>
              </h3>
              {selectedCard.transactions?.length ? (
                <DataTable
                  columns={[t("time"), t("status"), t("value"), t("note")]}
                  rows={selectedCard.transactions.map((tx) => [
                    formatDateTime(tx.createdAt),
                    <Badge key="type" tone={tx.type === "REDEEM" ? "amber" : "emerald"}>{tx.type}</Badge>,
                    <span key="amt" className="font-mono font-semibold tabular-nums">{formatCurrency(tx.amount)}</span>,
                    tx.note ?? "—",
                  ])}
                />
              ) : (
                <p className="text-xs text-foreground-secondary">{t("empty")}</p>
              )}
            </div>
          ) : null}
        </Section>

        {canEdit ? (
          <Section title={t("issueGiftCard")}>
            <form onSubmit={handleIssue} className="space-y-4">
              <Field
                label={t("code")}
                required
                placeholder="GC-2026-001"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
              <Field
                label={t("giftCardBalance")}
                type="number"
                min="0.01"
                step="0.01"
                required
                value={initialBalance}
                onChange={(e) => setInitialBalance(e.target.value)}
              />
              <PageAction type="submit" disabled={saving || !activeStoreId}>
                <Plus size={16} aria-hidden="true" /> {t("issueGiftCard")}
              </PageAction>
            </form>
          </Section>
        ) : null}
      </div>
    </DashboardShell>
  );
}
