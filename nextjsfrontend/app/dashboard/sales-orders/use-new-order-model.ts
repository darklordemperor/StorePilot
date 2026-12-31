import { createSubmissionGate, createDraftScope } from "@/lib/form-lifecycle";
import { splitAmounts, usesGiftCard } from "./order-payment";
import {
  type FormEvent,
  type KeyboardEvent,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { useStoreContext } from "@/components/store-context-provider";
import {
  api,
  ApiError,
  type Branch,
  type CreateSalesOrderInput,
  type SellableProduct,
  type Store,
} from "@/lib/api";
import { createClientReference } from "@/lib/client-reference";
import { formatCurrency } from "@/lib/dashboard-data";
import { calculateOrderTotals, maxPointsFor } from "@/lib/draft-totals";
import { getServerPlatformOs, readClientPlatformOs, subscribePlatformOs } from "@/lib/platform-shortcut";
import { emptyOrderLine, orderSubtotal, priceOrderLines } from "./order-line-data";
import { isCartGone, toHeldForm, useHeldCarts } from "./use-held-carts";
import { useOrderProducts } from "./use-order-products";
import { usePromoDiscount } from "./use-promo-discount";
import { useApiResource } from "@/lib/use-api-resource";

import { buildSaleInput, matchingAttempt, type NewOrderForm, type SaleAttempt } from "./sale-submission";
export type { NewOrderForm } from "./sale-submission";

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

export function useNewOrderModel({
  stores,
  branches,
  stockRevision,
  orderNumberRef,
  busy,
  saving,
  onCreate,
}: {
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
  const platformOs = useSyncExternalStore(subscribePlatformOs, readClientPlatformOs, getServerPlatformOs);
  const scanInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const submitAfterScan = useRef(false);
  const attempt = useRef<SaleAttempt | null>(null);
  const [form, setForm] = useState(initialForm);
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
  const branch =
    (effectiveBranchId ? branches.find((item) => item.id === effectiveBranchId) : undefined) ?? branches[0];
  const storeId = branch?.storeId;
  const { customerId } = form;
  const heldCarts = useHeldCarts(storeId);
  const {
    products,
    remember,
    error: productsError,
  } = useOrderProducts({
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
  const subtotal = orderSubtotal(pricedLines);
  const promoCode = form.promoCode.trim();
  const promo = usePromoDiscount(branch?.storeId, promoCode, subtotal);
  const hasSelectedItems = form.lines.some((line) => Boolean(line.productId));

  const [scans] = useState(createDraftScope);
  function resetScans() {
    scans.reset();
    submitAfterScan.current = false;
    setScansRunning(0);
    setScanMessage("");
    setScanInput("");
  }

  async function parkCurrentCart() {
    if (!hasSelectedItems || !branch) return;
    const { customerName } = form;
    const itemCount = form.lines.filter((l) => l.productId).length;
    const label = `${customerName ? `${customerName} · ` : ""}${t("cartItems").replace("{count}", String(itemCount))} · ${formatCurrency(subtotal)}`;
    setCreated(false);
    setError("");
    try {
      // The form is emptied only when the server has the cart.
      if (await heldCarts.hold({ branchId: branch.id, label: label.slice(0, 300), form: toHeldForm(form) })) {
        resetScans();
        setForm({ ...initialForm, branchId: branch.id });
      }
    } catch (failure) {
      setError(failure instanceof ApiError ? failure : t("requestFailed"));
    }
  }

  async function takeHeldCart(id: string, resume: boolean) {
    setCreated(false);
    setError("");
    try {
      const cart = await heldCarts.take(id);
      if (!cart || !resume) return;
      resetScans();
      setForm({
        ...cart.form,
        branchId: cart.branchId,
        customerId: cart.form.customerId ?? "",
        taxRate: cart.form.taxRate ?? null,
        lines: cart.form.lines.map((line, index) => ({ ...line, key: `held-${cart.id}-${index}` })),
      });
    } catch (failure) {
      if (isCartGone(failure)) setError(t("heldCartTaken"));
      else setError(failure instanceof ApiError ? failure : t("requestFailed"));
    }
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
  const { primaryAmount, secondaryAmount, validSplit } = splitAmounts(
    totals.totalAmount, form.splitPayment, form.secondaryPaymentAmount, !promo.isChecking && !promo.error,
  );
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
    resetScans();
    setForm((current) => ({ ...(changedStore ? initialForm : current), branchId }));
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
    const currentCart = scans.capture();
    let match: SellableProduct | undefined;
    try {
      const { items } = await api.sellableProducts(auth.accessToken, {
        storeId,
        branchId: branch?.id,
        search: scanned,
      });
      if (!currentCart()) return;
      match =
        items.find((item) => item.sku.toLowerCase() === query || item.barcode?.toLowerCase() === query) ??
        items.find((item) => item.name.toLowerCase().includes(query));
      if (!match) setScanMessage(`${t("posScanNotFound")} (${scanned})`);
    } catch (failure) {
      if (!currentCart()) return;
      setScanMessage(failure instanceof ApiError ? failure.message : t("requestFailed"));
    } finally {
      if (currentCart()) setScansRunning((current) => current - 1);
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

  const [submission] = useState(createSubmissionGate);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || !branch || busy || !submission.enter()) return;
    setError("");
    setCreated(false);
    try {
      const input = buildSaleInput({
        form, branch, pricedLines, primaryAmount, secondaryAmount, validSplit,
        discountValue, taxRateValue, taxInclusive, pointsToRedeem,
      });
      attempt.current = matchingAttempt(input, attempt.current, createClientReference);
      await onCreate({ ...input, idempotencyKey: attempt.current.key });
      attempt.current = null;
      resetScans();
      setForm(initialForm);
      setCreated(true);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure : t("requestFailed"));
    } finally {
      submission.release();
    }
  }

  const needsGiftCard = usesGiftCard(form);
  useEffect(() => {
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
  }, [
    auth?.accessToken,
    branch?.storeId,
    form.giftCardCode,
    needsGiftCard,
    t,
  ]);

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

  return {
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
    paymentFields: {
      needsGiftCard,
      t,
      form,
      setForm,
      giftCardPreview,
      setGiftCardPreview,
      giftCardLookupError,
      setGiftCardLookupError,
    },
    discountFields: {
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
    },
    heldCartPanel: { branches, t, branch, heldCarts, takeHeldCart },
  };
}
