"use client";

import { Download, Pencil, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useCallback, useState } from "react";
import { TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard-shell";
import { Badge, DataTable, Field, PageAction, PaginationBar, Section, StatCard } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ResourceState } from "@/components/resource-state";
import { useStoreContext } from "@/components/store-context-provider";
import { api, ApiError, type Expense, type ExpenseCategory } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency, formatDateTime, formatYmdInTimeZone } from "@/lib/dashboard-data";
import { canDeleteOwnerOnly, canManage } from "@/lib/roles";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";

const CATEGORIES: ExpenseCategory[] = ["RENT", "UTILITIES", "PAYROLL", "SUPPLIES", "MARKETING", "OTHER"];
const PAGE_SIZE = 20;
const DAY_MS = 86_400_000;

/** The same time of day on another date. */
function moveToDate(time: number, from: string, to: string) {
  return new Date(time + Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) * DAY_MS).toISOString();
}

export default function ExpensesPage() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const { activeStoreId, defaultBranchId, timezone } = useStoreContext();
  const canEdit = canManage(auth?.user.role);
  const canDelete = canDeleteOwnerOnly(auth?.user.role);

  const [filterCategory, setFilterCategory] = useState<ExpenseCategory | "">("");
  const [filterBranchId, setFilterBranchId] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const scopeKey = `${activeStoreId}|${filterBranchId}|${filterCategory}|${startDate}|${endDate}`;
  const [pageState, setPageState] = useState({ scope: scopeKey, value: 1 });
  const page = pageState.scope === scopeKey ? pageState.value : 1;
  const setPage = (next: number) => setPageState({ scope: scopeKey, value: Math.max(1, next) });

  const loadExpenses = useCallback(
    (token: string) =>
      api.expenses(token, {
        storeId: activeStoreId || undefined,
        branchId: filterBranchId || undefined,
        category: filterCategory || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        offset: (page - 1) * PAGE_SIZE,
        limit: PAGE_SIZE + 1,
      }),
    [activeStoreId, filterBranchId, filterCategory, startDate, endDate, page],
  );
  const loadBranches = useCallback((token: string) => api.branches(token), []);
  const expenses = useApiResource(loadExpenses);
  const branches = useApiResource(loadBranches);

  const [category, setCategory] = useState<ExpenseCategory>("RENT");
  const [branchId, setBranchId] = useState("");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  /** Empty until it is changed. */
  const [paidOn, setPaidOn] = useState("");
  const [editing, setEditing] = useState<Expense | null>(null);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<ApiError | string>("");

  const storeBranches = (branches.data ?? []).filter((b) => !b.archivedAt && (!activeStoreId || b.storeId === activeStoreId));
  // The expense keeps its branch also when that one is archived.
  const formBranches = editing
    ? (branches.data ?? []).filter((b) => b.storeId === editing.storeId && (!b.archivedAt || b.id === editing.branchId))
    : storeBranches;
  const selectedBranchId = editing ? branchId : branchId || defaultBranchId;
  const savedDate = formatYmdInTimeZone(editing?.incurredAt, timezone);
  const rawRows = expenses.data ?? [];
  const rows = rawRows.slice(0, PAGE_SIZE);
  const hasNext = !expenses.isLoading && rawRows.length > PAGE_SIZE;
  const hasPrevious = !expenses.isLoading && page > 1;
  const totalAmount = rows.reduce((sum, item) => sum + Number(item.amount || 0), 0);

  function selectExpense(expense: Expense | null) {
    setEditing(expense);
    setCategory(expense?.category ?? "RENT");
    setBranchId(expense?.branchId ?? "");
    setAmount(expense ? String(Number(expense.amount)) : "");
    setDescription(expense?.description ?? "");
    setPaidOn("");
    setActionError("");
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || !(editing || activeStoreId) || saving) return;
    setSaving(true);
    setActionError("");
    try {
      const fields = {
        category,
        amount: Number(amount),
        description: description.trim(),
        incurredAt:
          paidOn && paidOn !== savedDate
            ? moveToDate(editing ? Date.parse(editing.incurredAt) : Date.now(), savedDate, paidOn)
            : undefined,
      };
      if (editing) {
        await api.updateExpense(auth.accessToken, editing.id, {
          ...fields,
          branchId: branchId === (editing.branchId ?? "") ? undefined : branchId || null,
        });
        selectExpense(null);
      } else {
        await api.createExpense(auth.accessToken, { ...fields, storeId: activeStoreId, branchId: selectedBranchId || undefined });
        setAmount("");
        setDescription("");
        setPaidOn("");
      }
      clearResourceCache("/expenses", "/statistics");
      expenses.reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    if (!auth?.accessToken || saving) return;
    setSaving(true);
    setActionError("");
    try {
      await api.deleteExpense(auth.accessToken, id);
      if (editing?.id === id) selectExpense(null);
      clearResourceCache("/expenses", "/statistics");
      expenses.reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setSaving(false);
    }
  }

  function exportCsv() {
    downloadCsv("storepilot-expenses.csv", [
      ["Date", "Category", "Branch", "Description", "Amount"],
      ...rows.map((item) => [
        item.incurredAt,
        item.category,
        item.branch?.name ?? "",
        item.description,
        item.amount,
      ]),
    ]);
  }

  return (
    <DashboardShell
      title={t("expenses")}
      description={t("expensesDescription")}
      action={
        <PageAction onClick={exportCsv} disabled={!rows.length}>
          <Download size={16} aria-hidden="true" /> {t("exportCsv")}
        </PageAction>
      }
    >
      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        <StatCard label={t("totalExpenses")} value={expenses.isLoading && !expenses.data ? null : formatCurrency(totalAmount)} change={t("expenses")} tone="amber" />
        <StatCard label={t("expenseEntries")} value={expenses.isLoading && !expenses.data ? null : String(rows.length)} change={t("active")} tone="blue" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <Section title={t("expenses")}>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <select
              aria-label={t("category")}
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value as ExpenseCategory | "")}
              className="h-10 rounded-md border border-control-border bg-surface px-3 text-sm"
            >
              <option value="">{t("allCategories")}</option>
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
            <select
              aria-label={t("branch")}
              value={filterBranchId}
              onChange={(e) => setFilterBranchId(e.target.value)}
              className="h-10 rounded-md border border-control-border bg-surface px-3 text-sm"
            >
              <option value="">{t("allBranches")}</option>
              {storeBranches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
            <input
              type="date"
              aria-label={t("reportStartDate")}
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="h-10 rounded-md border border-control-border bg-surface px-3 text-sm"
            />
            <input
              type="date"
              aria-label={t("reportEndDate")}
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="h-10 rounded-md border border-control-border bg-surface px-3 text-sm"
            />
          </div>
          <RequestErrorNotice error={actionError} />
          <ResourceState
            skeleton={<TableSkeleton columns={6} stackOnMobile />}
            isLoading={expenses.isLoading}
            error={expenses.error}
            isEmpty={!rows.length}
            emptyTitle={t("empty")}
            emptyDescription={t("emptyDescription")}
            forbiddenTitle={t("forbidden")}
            forbiddenDescription={t("forbiddenDescription")}
            errorTitle={t("requestFailed")}
            retryLabel={t("retry")}
            onRetry={expenses.reload}
          >
            <DataTable
              stackOnMobile
              columns={[t("time"), t("category"), t("branch"), t("expenseDescription"), t("expenseAmount"), ...(canEdit ? [t("actions")] : [])]}
              rows={rows.map((item) => [
                <span key="date" className="whitespace-nowrap">{formatDateTime(item.incurredAt)}</span>,
                <Badge key="cat" tone="amber">{item.category}</Badge>,
                item.branch?.name ?? "—",
                item.description,
                <span key="amt" className="whitespace-nowrap font-semibold tabular-nums">{formatCurrency(item.amount)}</span>,
                ...(canEdit
                  ? [
                      <div key="actions" className="flex flex-wrap">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => selectExpense(item)}
                          className="inline-flex min-h-10 items-center gap-1 rounded-md whitespace-nowrap px-1 text-xs font-semibold text-foreground-secondary hover:bg-surface-muted disabled:opacity-50"
                        >
                          <Pencil size={14} aria-hidden="true" /> {t("edit")}
                        </button>
                        {canDelete ? (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleDelete(item.id)}
                            className="inline-flex min-h-10 items-center gap-1 rounded-md whitespace-nowrap px-1 text-xs font-semibold text-danger hover:bg-danger-surface disabled:opacity-50"
                          >
                            <Trash2 size={14} aria-hidden="true" /> {t("delete")}
                          </button>
                        ) : null}
                      </div>,
                    ]
                  : []),
              ])}
            />
          </ResourceState>
          <PaginationBar
            page={page}
            hasPrevious={hasPrevious}
            hasNext={hasNext}
            onPrevious={() => setPage(page - 1)}
            onNext={() => setPage(page + 1)}
            ariaLabel={t("expenses")}
          />
        </Section>

        {canEdit ? (
          <Section title={t(editing ? "editExpense" : "addExpense")}>
            <form onSubmit={handleSave} className="space-y-4">
              <label className="block text-sm font-semibold text-foreground-secondary">
                {t("category")}
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                  className="mt-1 h-11 w-full rounded-md border border-control-border bg-surface px-3 text-sm"
                >
                  {CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              </label>
              <label className="block text-sm font-semibold text-foreground-secondary">
                {t("branch")}
                <select
                  value={selectedBranchId}
                  onChange={(e) => setBranchId(e.target.value)}
                  className="mt-1 h-11 w-full rounded-md border border-control-border bg-surface px-3 text-sm"
                >
                  <option value="">{t("allBranches")}</option>
                  {formBranches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </label>
              <Field
                label={t("expenseAmount")}
                type="number"
                min="0.01"
                step="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <Field
                label={t("expenseDescription")}
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
              <Field
                label={t("expenseDate")}
                type="date"
                required
                value={paidOn || savedDate}
                onChange={(e) => setPaidOn(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <PageAction type="submit" disabled={saving || !(editing || activeStoreId)}>
                  {editing ? null : <Plus size={16} aria-hidden="true" />} {t(editing ? "saveChanges" : "addExpense")}
                </PageAction>
                {editing ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => selectExpense(null)}
                    className="min-h-11 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-foreground-secondary hover:bg-surface-muted"
                  >
                    {t("cancel")}
                  </button>
                ) : null}
              </div>
            </form>
          </Section>
        ) : null}
      </div>
    </DashboardShell>
  );
}
