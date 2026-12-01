"use client";

import { type FormEvent, type Ref, useId, useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { PageAction, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ApiError, type Branch, type CreateSalesOrderInput, type Customer, type InventoryStock, type Product, type Store } from "@/lib/api";
import { OrderItemsEditor, orderFieldClass } from "./order-items-editor";
import { emptyOrderLine, type OrderLine, priceOrderLines } from "./order-line-data";

type NewOrderForm = {
  orderNumber: string;
  status: "DRAFT" | "COMPLETED";
  branchId: string;
  customerId: string;
  lines: OrderLine[];
};

const initialForm: NewOrderForm = { orderNumber: "", status: "COMPLETED", branchId: "", customerId: "", lines: [emptyOrderLine] };

export function NewOrderEditor({ stores, branches, products, customers, inventory, orderNumberRef, busy, saving, onCreate }: {
  stores: Store[];
  branches: Branch[];
  products: Product[];
  customers: Customer[];
  inventory: InventoryStock[];
  orderNumberRef: Ref<HTMLInputElement>;
  busy: boolean;
  saving: boolean;
  onCreate: (input: CreateSalesOrderInput) => Promise<void>;
}) {
  const { t } = usePreferences();
  const branchHint = useId();
  const [form, setForm] = useState(initialForm);
  const [error, setError] = useState<ApiError | string>("");
  const [created, setCreated] = useState(false);
  const branch = form.branchId ? branches.find((item) => item.id === form.branchId) : branches[0];
  const storeProducts = products.filter((product) => product.storeId === branch?.storeId);
  const storeCustomers = customers.filter((customer) => customer.storeId === branch?.storeId);
  const customerId = storeCustomers.some((customer) => customer.id === form.customerId) ? form.customerId : "";
  const storeNames = new Map(stores.map((store) => [store.id, store.name]));
  const stock = new Map(inventory.filter((item) => item.branchId === branch?.id).map((item) => [item.productId, item.quantity]));
  const pricedLines = priceOrderLines(form.lines, storeProducts, stock, form.status === "COMPLETED");
  const uniqueProducts = new Set(form.lines.map((line) => line.productId));
  const canSubmit = branch && form.orderNumber.trim() && uniqueProducts.size === pricedLines.length && pricedLines.every((line) => line.valid && !line.insufficient);

  function selectBranch(branchId: string) {
    const changedStore = branches.find((item) => item.id === branchId)?.storeId !== branch?.storeId;
    setForm((current) => ({ ...current, branchId, ...(changedStore ? { customerId: "", lines: [emptyOrderLine] } : {}) }));
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || !branch || busy) return;
    setError("");
    setCreated(false);
    try {
      await onCreate({
        orderNumber: form.orderNumber,
        status: form.status,
        storeId: branch.storeId,
        branchId: branch.id,
        customerId: customerId || undefined,
        items: pricedLines.map(({ line, quantity, unitPrice }) => ({ productId: line.productId, quantity, unitPrice: Number(unitPrice) })),
      });
      setForm(initialForm);
      setCreated(true);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure : t("requestFailed"));
    }
  }

  return (
    <Section title={t("createOrder")}>
      <form aria-label={t("createOrder")} aria-busy={saving} onSubmit={submit}>
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          <label className="block text-sm font-semibold text-foreground-secondary">
            {t("order")}
            <input ref={orderNumberRef} required value={form.orderNumber} onChange={(event) => setForm((current) => ({ ...current, orderNumber: event.target.value }))} placeholder="SO-1049" className={`${orderFieldClass} placeholder:text-foreground-muted`} />
          </label>
          <label className="block text-sm font-semibold text-foreground-secondary">
            {t("branch")}
            <select required value={branch?.id ?? ""} aria-describedby={stores.length > 1 ? branchHint : undefined} onChange={(event) => selectBranch(event.target.value)} className={orderFieldClass}>
              <option value="" disabled>{t("selectBranch")}</option>
              {branches.map((item) => <option key={item.id} value={item.id}>{stores.length > 1 ? `${storeNames.get(item.storeId) ?? item.name} · ${item.name}` : item.name}</option>)}
            </select>
          </label>
          {stores.length > 1 ? <p id={branchHint} className="text-xs text-foreground-secondary">{t("switchStoreClearsItems")}</p> : null}
          <label className="block text-sm font-semibold text-foreground-secondary">
            {t("customer")}
            <select value={customerId} onChange={(event) => setForm((current) => ({ ...current, customerId: event.target.value }))} className={orderFieldClass}>
              <option value="">{t("noCustomer")}</option>
              {storeCustomers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
            </select>
          </label>
          <label className="block text-sm font-semibold text-foreground-secondary">
            {t("status")}
            <select value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value as NewOrderForm["status"] }))} className={orderFieldClass}>
              <option value="COMPLETED">{t("completed")}</option>
              <option value="DRAFT">{t("draft")}</option>
            </select>
          </label>
          <OrderItemsEditor lines={pricedLines} products={storeProducts} onChange={(lines) => setForm((current) => ({ ...current, lines }))} />
          <RequestErrorNotice error={error} />
          {created ? <p role="status" className="rounded-md bg-success-surface px-3 py-2 text-sm font-medium text-success">{t("orderCreated")}</p> : null}
          <PageAction type="submit" disabled={!canSubmit || busy}>{t(saving ? "loading" : "createOrder")}</PageAction>
        </fieldset>
      </form>
    </Section>
  );
}
