"use client";

import { PageAction, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { SearchPicker } from "@/components/search-picker";
import { type PaymentMethod } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import { formatShortcutHint } from "@/lib/platform-shortcut";
import { OrderItemsEditor, orderFieldClass } from "./order-items-editor";
import { OrderPriceSummary } from "./order-price-summary";
import { useNewOrderModel, type NewOrderForm } from "./use-new-order-model";

export function NewOrderEditor(props: Parameters<typeof useNewOrderModel>[0]) {
  const model = useNewOrderModel(props);
  const {
    stores,
    branches,
    orderNumberRef,
    busy,
    saving,
    t,
    branchHint,
    platformOs,
    scanInputRef,
    formRef,
    form,
    setForm,
    scanInput,
    setScanInput,
    scanMessage,
    error,
    created,
    branch,
    storeId,
    customerId,
    heldCarts,
    remember,
    productsError,
    loadCustomers,
    points,
    storeNames,
    pricedLines,
    hasSelectedItems,
    parkCurrentCart,
    canSubmit,
    selectBranch,
    handleQuickScan,
    submit,
  } = model;
  return (
    <Section title={t("createOrder")}>
      <form ref={formRef} aria-label={t("createOrder")} aria-busy={saving} onSubmit={submit}>
        <fieldset disabled={busy || heldCarts.isBusy} className="min-w-0 space-y-4">
          <label className="block text-sm font-semibold text-foreground-secondary">
            {t("order")}
            <input
              ref={orderNumberRef}
              required
              value={form.orderNumber}
              onChange={(event) => setForm((current) => ({ ...current, orderNumber: event.target.value }))}
              placeholder="SO-1049"
              className={`${orderFieldClass} placeholder:text-foreground-muted`}
            />
          </label>
          <label className="block text-sm font-semibold text-foreground-secondary">
            {t("branch")}
            <select
              required
              value={branch?.id ?? ""}
              aria-describedby={stores.length > 1 ? branchHint : undefined}
              onChange={(event) => selectBranch(event.target.value)}
              className={orderFieldClass}
            >
              <option value="" disabled>
                {t("selectBranch")}
              </option>
              {branches.map((item) => (
                <option key={item.id} value={item.id}>
                  {stores.length > 1 ? `${storeNames.get(item.storeId) ?? item.name} · ${item.name}` : item.name}
                </option>
              ))}
            </select>
          </label>
          {stores.length > 1 ? (
            <p id={branchHint} className="text-xs text-foreground-secondary">
              {t("switchStoreClearsItems")}
            </p>
          ) : null}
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
          <p className="text-xs text-foreground-secondary">
            {formatShortcutHint(t("posShortcutHint"), "Enter", platformOs)}
          </p>
          {scanMessage ? (
            <p role="status" className="text-xs font-medium text-warning">
              {scanMessage}
            </p>
          ) : null}
          <SearchPicker
            label={t("customer")}
            selected={customerId ? { id: customerId, name: form.customerName ?? "" } : null}
            placeholder={t("noCustomer")}
            noneLabel={t("noCustomer")}
            describe={(customer) => customer.phone ?? customer.email ?? ""}
            load={loadCustomers}
            onPick={(customer) =>
              setForm((current) => ({
                ...current,
                customerId: customer?.id ?? "",
                customerName: customer?.name ?? "",
                pointsToRedeem: "0",
              }))
            }
            className={orderFieldClass}
          />
          <PaymentFields {...model.paymentFields} />
          <OrderItemsEditor
            lines={pricedLines}
            storeId={storeId}
            branchId={branch?.id}
            onPick={remember}
            onChange={(lines) => setForm((current) => ({ ...current, lines }))}
          />
          <DiscountFields {...model.discountFields} />
          <RequestErrorNotice error={productsError ?? points.error} />
          <RequestErrorNotice error={error} />
          <RequestErrorNotice error={heldCarts.error} />
          <HeldCarts {...model.heldCartPanel} />
          {created ? (
            <p role="status" className="rounded-md bg-success-surface px-3 py-2 text-sm font-medium text-success">
              {t("orderCreated")}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <PageAction type="submit" disabled={!canSubmit || busy}>
              {t(saving ? "loading" : "createOrder")}
            </PageAction>
            <button
              type="button"
              disabled={!hasSelectedItems || busy}
              onClick={() => void parkCurrentCart()}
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

function PaymentFields({
  t,
  form,
  setForm,
  giftCardPreview,
  setGiftCardPreview,
  giftCardLookupError,
  setGiftCardLookupError,
}: ReturnType<typeof useNewOrderModel>["paymentFields"]) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-semibold text-foreground-secondary">
          {t("status")}
          <select
            value={form.status}
            onChange={(event) =>
              setForm((current) => ({ ...current, status: event.target.value as NewOrderForm["status"] }))
            }
            className={orderFieldClass}
          >
            <option value="COMPLETED">{t("completed")}</option>
            <option value="DRAFT">{t("draft")}</option>
          </select>
        </label>
        <label className="block text-sm font-semibold text-foreground-secondary">
          {t("paymentMethod")}
          <select
            value={form.paymentMethod}
            onChange={(event) =>
              setForm((current) => ({ ...current, paymentMethod: event.target.value as PaymentMethod }))
            }
            className={orderFieldClass}
          >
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
              {giftCardPreview.isExpired
                ? ` · ${t("expired")}`
                : !giftCardPreview.isActive
                  ? ` · ${t("inactive")}`
                  : ""}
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
              onChange={(event) =>
                setForm((current) => ({ ...current, secondaryPaymentMethod: event.target.value as PaymentMethod }))
              }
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
              onChange={(event) =>
                setForm((current) => ({ ...current, secondaryPaymentAmount: event.target.value }))
              }
              className={orderFieldClass}
            />
          </label>
        </div>
      ) : null}
    </>
  );
}

function DiscountFields({
  t,
  pointsHint,
  form,
  setForm,
  customerId,
  promo,
  taxRate,
  taxRateValue,
  taxInclusive,
  pointsToRedeem,
  pointValue,
  pointBalance,
  usablePoints,
  pointsProblem,
  totals,
}: ReturnType<typeof useNewOrderModel>["discountFields"]) {
  return (
    <>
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
            onChange={(event) =>
              setForm((current) => ({ ...current, promoCode: event.target.value.toUpperCase() }))
            }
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
          <p
            id={pointsHint}
            role="status"
            className={pointsProblem ? "font-semibold text-danger" : "text-foreground-secondary"}
          >
            {t("pointBalance")}: {pointBalance ?? "…"} ·{" "}
            {t("pointWorth").replace("{amount}", formatCurrency(pointValue))}
            {pointsProblem ? ` · ${pointsProblem}` : ""}
          </p>
          {usablePoints > 0 && pointsToRedeem !== usablePoints ? (
            <button
              type="button"
              onClick={() => setForm((current) => ({ ...current, pointsToRedeem: String(usablePoints) }))}
              className="min-h-11 font-semibold text-primary"
            >
              {t("usePoints").replace("{count}", String(usablePoints))}
            </button>
          ) : null}
        </div>
      ) : null}
      <p
        role="status"
        className={`text-xs font-medium empty:hidden ${promo.error ? "text-danger" : "text-foreground-secondary"}`}
      >
        {promo.isChecking
          ? t("checkingPromoCode")
          : (promo.error?.message ??
            (promo.discount > 0 ? `${t("promoCodeApplied")}: -${formatCurrency(promo.discount)}` : ""))}
      </p>
      <OrderPriceSummary {...totals} taxRate={taxRateValue} taxInclusive={taxInclusive} />
    </>
  );
}

function HeldCarts({
  branches,
  t,
  branch,
  heldCarts,
  takeHeldCart,
}: ReturnType<typeof useNewOrderModel>["heldCartPanel"]) {
  return (
    <>
      {heldCarts.carts.length > 0 ? (
        <div className="rounded-md border border-ui-border bg-surface-muted/50 p-2.5 text-xs">
          <div className="mb-1.5 font-bold uppercase tracking-wider text-foreground-secondary">
            {t("heldCarts")} ({heldCarts.carts.length})
          </div>
          <div className="flex flex-wrap gap-2">
            {heldCarts.carts.map((cart) => (
              <div
                key={cart.id}
                className="inline-flex items-center gap-1.5 rounded-md border border-ui-border bg-surface px-2 py-1"
              >
                <span className="font-medium text-foreground">
                  {cart.branchId === branch?.id
                    ? ""
                    : `${branches.find((item) => item.id === cart.branchId)?.name ?? ""} · `}
                  {cart.label}
                </span>
                <button
                  type="button"
                  onClick={() => void takeHeldCart(cart.id, true)}
                  className="font-semibold text-primary hover:underline"
                >
                  {t("resumeCart")}
                </button>
                <button
                  type="button"
                  aria-label={t("delete")}
                  onClick={() => void takeHeldCart(cart.id, false)}
                  className="text-danger hover:underline"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}
