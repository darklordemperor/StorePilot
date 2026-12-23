"use client";

import Link from "next/link";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { useOrderProducts } from "@/app/dashboard/sales-orders/use-order-products";
import { useAuth } from "@/components/auth-provider";
import { TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { Badge, DataTable, PageAction, Section } from "@/components/dashboard-ui";
import { Pager } from "@/components/pager";
import { ProductPicker } from "@/components/product-picker";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ResourceState } from "@/components/resource-state";
import { api, ApiError, type StockTransfer } from "@/lib/api";
import { formatDateTime } from "@/lib/dashboard-data";
import { canManage } from "@/lib/roles";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import { usePagedList } from "@/lib/use-paged-list";

const fieldClass = "mt-1 h-11 w-full min-w-0 rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field";
const emptyLine = { id: 0, productId: "", quantity: "1" };
const initialForm = { sourceBranchId: "", destinationBranchId: "", lines: [emptyLine] };
const maxQuantity = 2_147_483_647;
const statusLabels = {
  REQUESTED: { label: "transferRequested", tone: "amber" },
  APPROVED: { label: "transferApproved", tone: "blue" },
  RECEIVED: { label: "transferReceived", tone: "emerald" },
  CANCELLED: { label: "transferCancelled", tone: "slate" },
} as const satisfies Record<StockTransfer["status"], { label: string; tone: string }>;

async function loadBranches(token: string) {
  const [branches, stores] = await Promise.all([api.branches(token), api.stores(token)]);
  return { branches, stores };
}

const loadTransfers = (token: string, { limit, offset }: { limit: number; offset: number }) =>
  api.stockTransfers(token, { limit: limit + 1, offset });

export function StockTransferQueue({ stockRevision, onReceived }: {
  /** Changes when stock may have changed. */
  stockRevision: string;
  onReceived: () => void;
}) {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const canApprove = canManage(auth?.user.role);
  const places = useApiResource(loadBranches);
  const { items: transfers, error, isLoading, reload, ...pager } = usePagedList(loadTransfers);
  const [form, setForm] = useState(initialForm);
  const nextLineId = useRef(1);
  const focusLineId = useRef<number | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<ApiError | string>("");
  const [actionError, setActionError] = useState<ApiError | string>("");
  const [notice, setNotice] = useState<"transferRequestSaved" | "transferApprovalSaved" | "transferReceiptSaved" | "transferCancellationSaved" | null>(null);
  const branches = places.data?.branches.filter((branch) => !branch.archivedAt) ?? [];
  const stores = places.data?.stores ?? [];
  const storeNames = new Map(stores.map((store) => [store.id, store.name]));
  const source = branches.find((branch) => branch.id === form.sourceBranchId);
  const destinations = branches.filter((branch) => branch.id !== source?.id && branch.storeId === source?.storeId);
  const { products, remember, error: productsError } = useOrderProducts({
    storeId: source?.storeId,
    branchId: source?.id,
    productIds: form.lines.map((line) => line.productId),
    revision: stockRevision,
  });
  const productIds = new Set(form.lines.map((line) => line.productId));
  const items = form.lines.map(({ productId, quantity }) => ({ productId, quantity: Number(quantity) }));
  const valid = source && destinations.some((branch) => branch.id === form.destinationBranchId) && productIds.size === items.length && items.every(({ productId, quantity }) => products.has(productId) && Number.isInteger(quantity) && quantity > 0 && quantity <= maxQuantity);

  function refreshTransfers() {
    clearResourceCache("/stock-transfers");
    reload();
  }

  function updateLine(id: number, change: Partial<Pick<typeof emptyLine, "productId" | "quantity">>) {
    setForm((current) => ({ ...current, lines: current.lines.map((line) => line.id === id ? { ...line, ...change } : line) }));
  }

  function addLine() {
    const id = nextLineId.current++;
    focusLineId.current = id;
    setForm((current) => ({ ...current, lines: [...current.lines, { ...emptyLine, id }] }));
  }

  function removeLine(index: number) {
    const adjacent = form.lines[index + 1] ?? form.lines[index - 1];
    if (!adjacent) return;
    focusLineId.current = adjacent.id;
    setForm((current) => ({ ...current, lines: current.lines.filter((_, lineIndex) => lineIndex !== index) }));
  }

  async function requestTransfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || !valid || pending) return;
    setRequestError("");
    setNotice(null);
    setPending("request");
    try {
      await api.createStockTransfer(auth.accessToken, { sourceBranchId: form.sourceBranchId, destinationBranchId: form.destinationBranchId, items });
      setForm(initialForm);
      setNotice("transferRequestSaved");
      refreshTransfers();
    } catch (failure) {
      setRequestError(failure instanceof ApiError ? failure : t("requestFailed"));
    } finally {
      setPending(null);
    }
  }

  async function changeTransfer(id: string, action: "approve" | "receive" | "cancel") {
    if (!auth?.accessToken || pending) return;
    setActionError("");
    setNotice(null);
    setPending(id);
    try {
      await api.transitionStockTransfer(auth.accessToken, id, action);
      const messages = { receive: "transferReceiptSaved", approve: "transferApprovalSaved", cancel: "transferCancellationSaved" } as const;
      setNotice(messages[action]);
      refreshTransfers();
      if (action === "receive") onReceived();
    } catch (failure) {
      setActionError(failure instanceof ApiError ? failure : t("requestFailed"));
    } finally {
      setPending(null);
    }
  }

  function branchLabel(branch: (typeof branches)[number]) {
    return stores.length > 1 ? `${storeNames.get(branch.storeId) ?? branch.name} · ${branch.name}` : branch.name;
  }

  return (
    <Section title={t("transferQueue")} aside={
      <button type="button" onClick={refreshTransfers} disabled={isLoading || Boolean(pending)} className="inline-flex min-h-11 items-center gap-2 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-primary shadow-ui-control enabled:hover:bg-surface-muted disabled:opacity-50">
        <RefreshCw size={16} aria-hidden="true" /> {t("refreshTransfers")}
      </button>
    }>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-3">
          <RequestErrorNotice error={actionError} />
          {notice ? <p role="status" className="rounded-md bg-success-surface p-3 text-sm font-semibold text-success">{t(notice)}</p> : null}
          <ResourceState skeleton={<TableSkeleton columns={6} stackOnMobile />} isLoading={isLoading} error={error} isEmpty={!transfers.length} emptyTitle={t("noTransfers")} emptyDescription={t("noTransfersDescription")} forbiddenTitle={t("forbidden")} forbiddenDescription={t("forbiddenDescription")} errorTitle={t("requestFailed")} retryLabel={t("retry")} onRetry={reload}>
            <DataTable stackOnMobile columns={[t("product"), t("transferSource"), t("transferDestination"), t("quantity"), t("status"), t("time"), t("actions")]} rows={transfers.map((transfer) => {
              const status = statusLabels[transfer.status];
              const action = transfer.status === "REQUESTED" && canApprove ? "approve" : transfer.status === "APPROVED" ? "receive" : null;
              const canCancel = canApprove && (transfer.status === "REQUESTED" || transfer.status === "APPROVED");
              return [
                <div key="products"><ul className="space-y-0.5 font-semibold">{transfer.items.map((item) => <li key={item.productId}>{item.product.name} <span className="whitespace-nowrap text-foreground-secondary">× {item.quantity}</span></li>)}</ul><p title={transfer.id} className="mt-1 text-xs text-foreground-muted">{t("transferReference")} {transfer.id.slice(0, 8)}</p></div>,
                transfer.sourceBranch.name,
                transfer.destinationBranch.name,
                transfer.quantity,
                <span key="status" className="whitespace-nowrap"><Badge tone={status.tone}>{t(status.label)}</Badge></span>,
                formatDateTime(transfer.cancelledAt ?? transfer.receivedAt ?? transfer.approvedAt ?? transfer.createdAt),
                <div key="actions" className="flex flex-wrap gap-1" aria-busy={pending === transfer.id}>
                  <Link href={`/dashboard/inventory/transfers/${encodeURIComponent(transfer.id)}/print`} className="inline-flex min-h-11 items-center whitespace-nowrap rounded-md px-2 text-sm font-semibold text-foreground-secondary hover:bg-surface-muted">{t("printTransferSlip")}</Link>
                  {action ? <button type="button" disabled={Boolean(pending)} onClick={() => changeTransfer(transfer.id, action)} className="min-h-11 whitespace-nowrap rounded-md px-2 text-sm font-semibold text-primary enabled:hover:bg-selected/40 disabled:opacity-50">{t(action === "approve" ? "approveTransfer" : "receiveTransfer")}</button> : null}
                  {canCancel ? <button type="button" disabled={Boolean(pending)} onClick={() => changeTransfer(transfer.id, "cancel")} className="min-h-11 whitespace-nowrap rounded-md px-2 text-sm font-semibold text-danger enabled:hover:bg-danger-surface disabled:opacity-50">{t("cancelTransfer")}</button> : null}
                </div>,
              ];
            })} />
          </ResourceState>
          <Pager {...pager} label={t("transferPages")} isLoading={isLoading} onChange={pager.setPage} />
        </div>

        <form aria-label={t("requestTransfer")} onSubmit={requestTransfer} className="min-w-0 rounded-lg border border-ui-border bg-surface-muted p-4">
          <h3 className="text-sm font-bold text-foreground">{t("requestTransfer")}</h3>
          <p className="mt-1 text-sm text-foreground-secondary">{t("transferFormDescription")}</p>
          <fieldset disabled={Boolean(pending) || !places.data} className="mt-3 min-w-0 space-y-3">
            <label className="block text-sm font-semibold text-foreground-secondary">
              {t("transferSource")}
              <select required value={form.sourceBranchId} onChange={(event) => { setForm({ ...initialForm, sourceBranchId: event.target.value }); setRequestError(""); }} className={fieldClass}>
                <option value="">{t("selectBranch")}</option>
                {branches.map((branch) => <option key={branch.id} value={branch.id}>{branchLabel(branch)}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold text-foreground-secondary">
              {t("transferDestination")}
              <select required disabled={!source} value={form.destinationBranchId} onChange={(event) => setForm({ ...form, destinationBranchId: event.target.value })} className={fieldClass}>
                <option value="">{t("selectBranch")}</option>
                {destinations.map((branch) => <option key={branch.id} value={branch.id}>{branchLabel(branch)}</option>)}
              </select>
            </label>
            {form.lines.map((line, index) => (
              <fieldset key={line.id} className="min-w-0 space-y-2 rounded-md border border-ui-border p-3">
                <legend className="px-1 text-xs font-semibold text-foreground-secondary">{t("orderItem")} {index + 1}</legend>
                <ProductPicker
                  storeId={source?.storeId}
                  branchId={source?.id}
                  selected={products.get(line.productId) ?? null}
                  disabledIds={productIds}
                  inputRef={(element) => { if (element && focusLineId.current === line.id) { focusLineId.current = null; element.focus(); } }}
                  onPick={(product) => { remember(product); updateLine(line.id, { productId: product.id }); }}
                  className={fieldClass}
                />
                <label className="block text-sm font-semibold text-foreground-secondary">{t("quantity")}
                  <input type="number" required min="1" max={maxQuantity} step="1" value={line.quantity} onChange={(event) => updateLine(line.id, { quantity: event.target.value })} className={fieldClass} />
                </label>
                {products.has(line.productId) ? <p className="text-sm text-foreground-secondary">{t("availableStock")} {products.get(line.productId)?.quantity ?? 0}</p> : null}
                {form.lines.length > 1 ? <button type="button" onClick={() => removeLine(index)} aria-label={`${t("removeOrderItem")} ${index + 1}`} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-danger"><Trash2 size={14} aria-hidden="true" /> {t("removeOrderItem")}</button> : null}
              </fieldset>
            ))}
            <button type="button" disabled={form.lines.some((line) => !line.productId)} onClick={addLine} className="inline-flex min-h-11 items-center gap-2 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-primary enabled:hover:bg-selected/40 disabled:opacity-50"><Plus size={16} aria-hidden="true" /> {t("addOrderItem")}</button>
            <RequestErrorNotice error={requestError || places.error || productsError} />
            <PageAction type="submit" disabled={!valid || Boolean(pending)}>{t(pending === "request" ? "loading" : "requestTransfer")}</PageAction>
          </fieldset>
        </form>
      </div>
    </Section>
  );
}
