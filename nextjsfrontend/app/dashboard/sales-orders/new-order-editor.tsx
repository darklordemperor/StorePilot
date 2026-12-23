"use client";

import { type FormEvent, type KeyboardEvent, type Ref, useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { PageAction, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { SearchPicker } from "@/components/search-picker";
import {
  api,
  ApiError,
  type Branch,
  type CreateSalesOrderInput,
  type PaymentMethod,
  type SellableProduct,
  type Store,
} from "@/lib/api";
import { createClientReference } from "@/lib/client-reference";
import { formatCurrency } from "@/lib/dashboard-data";
import { calculateOrderTotals, maxPointsFor } from "@/lib/draft-totals";
import {
  formatShortcutHint,
  getServerPlatformOs,
  readClientPlatformOs,
  subscribePlatformOs,
} from "@/lib/platform-shortcut";
import { OrderItemsEditor, orderFieldClass } from "./order-items-editor";
import { emptyOrderLine, type OrderLine, priceOrderLines } from "./order-line-data";
import { OrderPriceSummary } from "./order-price-summary";
import { useOrderProducts } from "./use-order-products";
import { usePromoDiscount } from "./use-promo-discount";
import { useApiResource } from "@/lib/use-api-resource";

type NewOrderForm = {
  orderNumber: string;
  status: "DRAFT" | "COMPLETED";
  branchId: string;
  customerId: string;
  customerName?: string;
  paymentMethod: PaymentMethod;
  splitPayment: boolean;
  secondaryPaymentMethod: PaymentMethod;
  secondaryPaymentAmount: string;
  discountAmount: string;
  /** Null until it is changed here: the rate of the store counts then. */
  taxRate: string | null;
  promoCode: string;
  pointsToRedeem: string;
  giftCardCode: string;
  lines: OrderLine[];
};

const initialForm: NewOrderForm = {
  orderNumber: "",
  status: "COMPLETED",
  branchId: "",
  customerId: "",
  customerName: "",
  paymentMethod: "CASH",
  splitPayment: false,
  secondaryPaymentMethod: "QR",
  secondaryPaymentAmount: "0",
  discountAmount: "0",
  taxRate: null,
  promoCode: "",
  pointsToRedeem: "0",
  giftCardCode: "",
  lines: [emptyOrderLine],
};

const PARKED_CARTS_KEY = "storepilot:parked-carts";

type ParkedCart = {
  id: string;
  label: string;
  savedAt: string;
  form: NewOrderForm;
};

function readParkedCarts(): ParkedCart[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PARKED_CARTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ParkedCart[]).slice(0, 5) : [];
  } catch {
    return [];
  }
}

export function NewOrderEditor({ stores, branches, stockRevision, orderNumberRef, busy, saving, onCreate }: {
  stores: Store[];
  branches: Branch[];
  /** Changes when stock may have changed. */
  stockRevision: string;
  orderNumberRef: Ref<HTMLInputElement>;
  busy: boolean;
  saving: boolean;
  onCreate: (input: CreateSalesOrderInput) => Promise<void>;
}) {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const { defaultBranchId } = useStoreContext();
  const branchHint = useId();
  const pointsHint = useId();
  const platformOs = useSyncExternalStore(
    subscribePlatformOs,
    readClientPlatformOs,
    getServerPlatformOs,
  );
  const scanInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const submitAfterScan = useRef(false);
  const attempt = useRef<{ sale: string; key: string } | null>(null);
  const [form, setForm] = useState(initialForm);
  const [parkedCarts, setParkedCarts] = useState<ParkedCart[]>(readParkedCarts);
  const [scanInput, setScanInput] = useState("");
  const [scansRunning, setScansRunning] = useState(0);
  const [scanMessage, setScanMessage] = useState("");
  const [error, setError] = useState<ApiError | string>("");
  const [created, setCreated] = useState(false);
  const [giftCardPreview, setGiftCardPreview] = useState<{
    balance: string;
    isActive: boolean;
    isExpired: boolean;
  } | null>(null);
  const [giftCardLookupError, setGiftCardLookupError] = useState("");
  const effectiveBranchId = form.branchId || defaultBranchId;
  const branch = (effectiveBranchId ? branches.find((item) => item.id === effectiveBranchId) : undefined) ?? branches[0];
  const storeId = branch?.storeId;
  const { customerId } = form;
  const { products, remember, error: productsError } = useOrderProducts({
    storeId,
    branchId: branch?.id,
    productIds: form.lines.map((line) => line.productId),
    revision: stockRevision,
  });
  const loadCustomers = useCallback(
    async (accessToken: string, { search, limit }: { search: string; limit: number }) => {
      const items = storeId ? await api.customers(accessToken, { storeId, search, limit }) : [];
      return { items, hasMore: items.length === limit };
    },
    [storeId],
  );
  const loadPoints = useCallback(
    async (accessToken: string) => (customerId ? api.customerPoints(accessToken, customerId) : null),
    [customerId],
  );
  const points = useApiResource(loadPoints, stockRevision);
  const storeNames = new Map(stores.map((store) => [store.id, store.name]));
  const pricedLines = priceOrderLines(form.lines, products, form.status === "COMPLETED");
  const uniqueProducts = new Set(form.lines.map((line) => line.productId));
  const subtotal = pricedLines.reduce((sum, item) => sum + item.cents, 0) / 100;
  const promoCode = form.promoCode.trim();
  const promo = usePromoDiscount(branch?.storeId, promoCode, subtotal);
  const hasSelectedItems = form.lines.some((line) => Boolean(line.productId));

  function persistParked(next: ParkedCart[]) {
    setParkedCarts(next);
    try {
      window.localStorage.setItem(PARKED_CARTS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota failures
    }
  }

  function parkCurrentCart() {
    if (!hasSelectedItems) return;
    const { customerName } = form;
    const itemCount = form.lines.filter((l) => l.productId).length;
    const entry: ParkedCart = {
      id: createClientReference(),
      label: `${customerName ? `${customerName} · ` : ""}${t("cartItems").replace("{count}", String(itemCount))} · ${formatCurrency(subtotal)}`,
      savedAt: new Date().toISOString(),
      form: { ...form, branchId: branch?.id ?? form.branchId },
    };
    persistParked([entry, ...parkedCarts].slice(0, 5));
    setForm({ ...initialForm, branchId: branch?.id ?? "" });
    setCreated(false);
    setError("");
  }

  function resumeParkedCart(cart: ParkedCart) {
    // Carts parked by an older version have the name only in their label.
    const customerName = cart.form.customerName ?? (cart.form.customerId ? cart.label.split(" · ")[0] : "");
    setForm({ ...cart.form, customerName });
    persistParked(parkedCarts.filter((item) => item.id !== cart.id));
    setCreated(false);
    setError("");
  }
  const discountValue = Math.max(0, Number(form.discountAmount) || 0);
  const store = stores.find((item) => item.id === storeId);
  const taxRate = form.taxRate ?? String(Number(store?.taxRate ?? 0));
  const taxRateValue = Math.min(100, Math.max(0, Number(taxRate) || 0));
  const taxInclusive = store?.taxInclusive ?? false;
  const pointsToRedeem = customerId ? Math.max(0, Math.floor(Number(form.pointsToRedeem) || 0)) : 0;
  const pointValue = Number(store?.pointValue ?? 1);
  const maxPoints = maxPointsFor(subtotal, discountValue, promo.discount, pointValue);
  const pointBalance = points.data?.balance;
  const usablePoints = Math.max(0, Math.min(maxPoints, pointBalance ?? 0));
  let pointsProblem = "";
  if (pointBalance !== undefined && pointsToRedeem > pointBalance) pointsProblem = t("pointsOverBalance");
  else if (pointsToRedeem > maxPoints) pointsProblem = t("pointsOverOrder").replace("{count}", String(maxPoints));
  const totals = calculateOrderTotals({
    subtotal,
    manualDiscount: discountValue,
    promoDiscount: promo.discount,
    points: pointsToRedeem,
    pointValue,
    taxRate: taxRateValue,
    taxInclusive,
  });
  const secondaryAmount = form.splitPayment ? Math.max(0, Math.round((Number(form.secondaryPaymentAmount) || 0) * 100) / 100) : 0;
  const primaryAmount = Math.round((totals.totalAmount - secondaryAmount) * 100) / 100;
  // Split amounts must match the server's total, so the promo code has to be checked first.
  const validSplit = !form.splitPayment || (secondaryAmount > 0 && primaryAmount > 0 && !promo.isChecking && !promo.error);
  const canSubmit =
    branch &&
    form.orderNumber.trim() &&
    discountValue <= subtotal &&
    validSplit &&
    !pointsProblem &&
    scansRunning === 0 &&
    uniqueProducts.size === pricedLines.length &&
    pricedLines.every((line) => line.valid && !line.insufficient);

  function selectBranch(branchId: string) {
    const changedStore = branches.find((item) => item.id === branchId)?.storeId !== branch?.storeId;
    setForm((current) => ({ ...current, branchId, ...(changedStore ? { customerId: "", customerName: "", lines: [emptyOrderLine] } : {}) }));
    setError("");
  }

  async function handleQuickScan(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const scanned = scanInput.trim();
    const query = scanned.toLowerCase();
    if (!query || !storeId || !auth) return;
    // Cleared at once, so the next scan does not join this one.
    setScanInput("");
    setScanMessage("");
    setScansRunning((current) => current + 1);
    let match: SellableProduct | undefined;
    try {
      const { items } = await api.sellableProducts(auth.accessToken, { storeId, branchId: branch?.id, search: scanned });
      match =
        items.find((item) => item.sku.toLowerCase() === query || item.barcode?.toLowerCase() === query) ??
        items.find((item) => item.name.toLowerCase().includes(query));
      if (!match) setScanMessage(`${t("posScanNotFound")} (${scanned})`);
    } catch (failure) {
      setScanMessage(failure instanceof ApiError ? failure.message : t("requestFailed"));
    } finally {
      setScansRunning((current) => current - 1);
    }
    if (!match) {
      submitAfterScan.current = false;
      setScanInput((current) => current || scanned);
      return;
    }
    const { id } = match;
    remember(match);
    setForm((current) => {
      const existingIndex = current.lines.findIndex((line) => line.productId === id);
      if (existingIndex >= 0) {
        const nextLines = current.lines.map((line, idx) =>
          idx === existingIndex ? { ...line, quantity: String((Number(line.quantity) || 0) + 1) } : line,
        );
        return { ...current, lines: nextLines };
      }
      const nonEmpty = current.lines.filter((line) => line.productId);
      return {
        ...current,
        lines: [...nonEmpty, { key: `scan-${id}-${Date.now()}`, productId: id, quantity: "1" }],
      };
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || !branch || busy) return;
    setError("");
    setCreated(false);
    try {
      const input: CreateSalesOrderInput = {
        orderNumber: form.orderNumber,
        status: form.status,
        storeId: branch.storeId,
        branchId: branch.id,
        customerId: customerId || undefined,
        paymentMethod: form.paymentMethod,
        payments:
          form.splitPayment && secondaryAmount > 0 && primaryAmount > 0
            ? [
                { method: form.paymentMethod, amount: primaryAmount },
                { method: form.secondaryPaymentMethod, amount: secondaryAmount },
              ]
            : undefined,
        discountAmount: discountValue > 0 ? discountValue : undefined,
        // Always sent, so the sale has the terms that were shown here.
        taxRate: taxRateValue,
        taxInclusive,
        promoCode: promoCode || undefined,
        pointsToRedeem: pointsToRedeem || undefined,
        giftCardCode: form.giftCardCode.trim() || undefined,
        items: pricedLines.map(({ line, quantity, unitPrice }) => ({ productId: line.productId, quantity, unitPrice: Number(unitPrice) })),
      };
      // Sending the same sale again reuses its key, so a lost reply cannot record it twice.
      const sale = JSON.stringify(input);
      if (attempt.current?.sale !== sale) attempt.current = { sale, key: createClientReference() };
      await onCreate({ ...input, idempotencyKey: attempt.current.key });
      attempt.current = null;
      setForm(initialForm);
      setCreated(true);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure : t("requestFailed"));
    }
  }

  useEffect(() => {
    const needsGiftCard =
      form.paymentMethod === "GIFT_CARD" ||
      (form.splitPayment && form.secondaryPaymentMethod === "GIFT_CARD");
    const code = form.giftCardCode.trim();
    if (!needsGiftCard || !code || !branch?.storeId || !auth?.accessToken) {
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await api.lookupGiftCard(auth.accessToken, branch.storeId, code);
        if (!cancelled) {
          setGiftCardPreview(res);
          setGiftCardLookupError("");
        }
      } catch (err) {
        if (!cancelled) {
          setGiftCardPreview(null);
          setGiftCardLookupError(err instanceof ApiError ? err.message : t("requestFailed"));
        }
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [auth?.accessToken, branch?.storeId, form.giftCardCode, form.paymentMethod, form.splitPayment, form.secondaryPaymentMethod, t]);

  useEffect(() => {
    function handleShortcut(event: globalThis.KeyboardEvent) {
      if (event.key === "F2") {
        event.preventDefault();
        scanInputRef.current?.focus();
        scanInputRef.current?.select();
      } else if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        // The scanned item is not on the order yet, so wait for it.
        if (scansRunning > 0) submitAfterScan.current = true;
        else formRef.current?.requestSubmit();
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [scansRunning]);

  useEffect(() => {
    if (scansRunning > 0 || !submitAfterScan.current) return;
    submitAfterScan.current = false;
    formRef.current?.requestSubmit();
  }, [scansRunning]);

  return (
    <Section title={t("createOrder")}>
      <form ref={formRef} aria-label={t("createOrder")} aria-busy={saving} onSubmit={submit}>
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
            {t("posQuickScan")}
            <input
              ref={scanInputRef}
              type="text"
              value={scanInput}
              onChange={(event) => setScanInput(event.target.value)}
              onKeyDown={handleQuickScan}
              placeholder={t("posQuickScanPlaceholder")}
              className={`${orderFieldClass} placeholder:text-foreground-muted`}
            />
          </label>
          <p className="text-xs text-foreground-secondary">{formatShortcutHint(t("posShortcutHint"), "Enter", platformOs)}</p>
          {scanMessage ? <p role="status" className="text-xs font-medium text-warning">{scanMessage}</p> : null}
          <SearchPicker
            label={t("customer")}
            selected={customerId ? { id: customerId, name: form.customerName ?? "" } : null}
            placeholder={t("noCustomer")}
            noneLabel={t("noCustomer")}
            describe={(customer) => customer.phone ?? customer.email ?? ""}
            load={loadCustomers}
            onPick={(customer) => setForm((current) => ({ ...current, customerId: customer?.id ?? "", customerName: customer?.name ?? "", pointsToRedeem: "0" }))}
            className={orderFieldClass}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-semibold text-foreground-secondary">
              {t("status")}
              <select value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value as NewOrderForm["status"] }))} className={orderFieldClass}>
                <option value="COMPLETED">{t("completed")}</option>
                <option value="DRAFT">{t("draft")}</option>
              </select>
            </label>
            <label className="block text-sm font-semibold text-foreground-secondary">
              {t("paymentMethod")}
              <select value={form.paymentMethod} onChange={(event) => setForm((current) => ({ ...current, paymentMethod: event.target.value as PaymentMethod }))} className={orderFieldClass}>
                <option value="CASH">{t("paymentCash")}</option>
                <option value="CARD">{t("paymentCard")}</option>
                <option value="QR">{t("paymentQr")}</option>
                <option value="TRANSFER">{t("paymentTransfer")}</option>
                <option value="GIFT_CARD">{t("paymentGiftCard")}</option>
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm font-semibold text-foreground-secondary">
            <input
              type="checkbox"
              checked={form.splitPayment}
              onChange={(event) => setForm((current) => ({ ...current, splitPayment: event.target.checked }))}
              className="h-4 w-4 rounded border-control-border"
            />
            {t("splitPayment")}
          </label>
          {form.paymentMethod === "GIFT_CARD" || (form.splitPayment && form.secondaryPaymentMethod === "GIFT_CARD") ? (
            <div className="space-y-1">
              <label className="block text-sm font-semibold text-foreground-secondary">
                {t("giftCardCode")}
                <input
                  type="text"
                  value={form.giftCardCode}
                  onChange={(event) => {
                    const nextCode = event.target.value.toUpperCase();
                    setForm((current) => ({ ...current, giftCardCode: nextCode }));
                    if (!nextCode.trim()) {
                      setGiftCardPreview(null);
                      setGiftCardLookupError("");
                    }
                  }}
                  placeholder="GC-VIP-100"
                  required
                  className={`${orderFieldClass} font-mono placeholder:text-foreground-muted`}
                />
              </label>
              {giftCardPreview ? (
                <p
                  role="status"
                  className={`text-xs font-semibold ${
                    !giftCardPreview.isActive || giftCardPreview.isExpired ? "text-danger" : "text-success"
                  }`}
                >
                  {t("giftCardBalance")}: {formatCurrency(giftCardPreview.balance)}
                  {giftCardPreview.isExpired ? ` · ${t("expired")}` : !giftCardPreview.isActive ? ` · ${t("inactive")}` : ""}
                </p>
              ) : giftCardLookupError ? (
                <p className="text-xs font-medium text-danger">{giftCardLookupError}</p>
              ) : null}
            </div>
          ) : null}
          {form.splitPayment ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-semibold text-foreground-secondary">
                {t("secondaryPaymentMethod")}
                <select
                  value={form.secondaryPaymentMethod}
                  onChange={(event) => setForm((current) => ({ ...current, secondaryPaymentMethod: event.target.value as PaymentMethod }))}
                  className={orderFieldClass}
                >
                  <option value="CASH">{t("paymentCash")}</option>
                  <option value="CARD">{t("paymentCard")}</option>
                  <option value="QR">{t("paymentQr")}</option>
                  <option value="TRANSFER">{t("paymentTransfer")}</option>
                </select>
              </label>
              <label className="block text-sm font-semibold text-foreground-secondary">
                {t("secondaryPaymentAmount")}
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={form.secondaryPaymentAmount}
                  onChange={(event) => setForm((current) => ({ ...current, secondaryPaymentAmount: event.target.value }))}
                  className={orderFieldClass}
                />
              </label>
            </div>
          ) : null}
          <OrderItemsEditor lines={pricedLines} storeId={storeId} branchId={branch?.id} onPick={remember} onChange={(lines) => setForm((current) => ({ ...current, lines }))} />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-semibold text-foreground-secondary">
              {t("orderDiscount")}
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.discountAmount}
                onChange={(event) => setForm((current) => ({ ...current, discountAmount: event.target.value }))}
                className={orderFieldClass}
              />
            </label>
            <label className="block text-sm font-semibold text-foreground-secondary">
              {t("orderTaxRate")}
              <input
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={taxRate}
                onChange={(event) => setForm((current) => ({ ...current, taxRate: event.target.value }))}
                className={orderFieldClass}
              />
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-semibold text-foreground-secondary">
              {t("promoCode")}
              <input
                type="text"
                value={form.promoCode}
                onChange={(event) => setForm((current) => ({ ...current, promoCode: event.target.value.toUpperCase() }))}
                placeholder="WELCOME10"
                className={`${orderFieldClass} placeholder:text-foreground-muted`}
              />
            </label>
            {customerId ? (
              <label className="block text-sm font-semibold text-foreground-secondary">
                {t("redeemPoints")}
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={form.pointsToRedeem}
                  aria-describedby={pointsHint}
                  aria-invalid={Boolean(pointsProblem) || undefined}
                  onChange={(event) => setForm((current) => ({ ...current, pointsToRedeem: event.target.value }))}
                  className={orderFieldClass}
                />
              </label>
            ) : null}
          </div>
          {customerId ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <p id={pointsHint} role="status" className={pointsProblem ? "font-semibold text-danger" : "text-foreground-secondary"}>
                {t("pointBalance")}: {pointBalance ?? "…"} · {t("pointWorth").replace("{amount}", formatCurrency(pointValue))}
                {pointsProblem ? ` · ${pointsProblem}` : ""}
              </p>
              {usablePoints > 0 && pointsToRedeem !== usablePoints ? (
                <button type="button" onClick={() => setForm((current) => ({ ...current, pointsToRedeem: String(usablePoints) }))} className="min-h-11 font-semibold text-primary">
                  {t("usePoints").replace("{count}", String(usablePoints))}
                </button>
              ) : null}
            </div>
          ) : null}
          <p role="status" className={`text-xs font-medium empty:hidden ${promo.error ? "text-danger" : "text-foreground-secondary"}`}>
            {promo.isChecking
              ? t("checkingPromoCode")
              : promo.error?.message ?? (promo.discount > 0 ? `${t("promoCodeApplied")}: -${formatCurrency(promo.discount)}` : "")}
          </p>
          <OrderPriceSummary {...totals} taxRate={taxRateValue} taxInclusive={taxInclusive} />
          <RequestErrorNotice error={productsError ?? points.error} />
          <RequestErrorNotice error={error} />
          {parkedCarts.length > 0 ? (
            <div className="rounded-md border border-ui-border bg-surface-muted/50 p-2.5 text-xs">
              <div className="mb-1.5 font-bold uppercase tracking-wider text-foreground-secondary">
                {t("heldCarts")} ({parkedCarts.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {parkedCarts.map((cart) => (
                  <div key={cart.id} className="inline-flex items-center gap-1.5 rounded-md border border-ui-border bg-surface px-2 py-1">
                    <span className="font-medium text-foreground">{cart.label}</span>
                    <button
                      type="button"
                      onClick={() => resumeParkedCart(cart)}
                      className="font-semibold text-primary hover:underline"
                    >
                      {t("resumeCart")}
                    </button>
                    <button
                      type="button"
                      aria-label={t("delete")}
                      onClick={() => persistParked(parkedCarts.filter((item) => item.id !== cart.id))}
                      className="text-danger hover:underline"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {created ? <p role="status" className="rounded-md bg-success-surface px-3 py-2 text-sm font-medium text-success">{t("orderCreated")}</p> : null}
          <div className="flex flex-wrap gap-2">
            <PageAction type="submit" disabled={!canSubmit || busy}>{t(saving ? "loading" : "createOrder")}</PageAction>
            <button
              type="button"
              disabled={!hasSelectedItems || busy}
              onClick={parkCurrentCart}
              className="inline-flex min-h-11 items-center rounded-md border border-control-border bg-surface px-3 text-sm font-semibold text-foreground hover:bg-surface-muted disabled:opacity-50"
            >
              {t("parkCart")}
            </button>
          </div>
        </fieldset>
      </form>
    </Section>
  );
}
