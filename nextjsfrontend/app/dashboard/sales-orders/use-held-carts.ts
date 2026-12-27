import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useLiveEvents } from "@/components/live-events-provider";
import { api, ApiError, type HeldCartInput } from "@/lib/api";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";

/** Carts were kept in the browser until the server held them. */
const LEGACY_KEY = "storepilot:parked-carts";

type LegacyCart = { label: string; form: Parameters<typeof toHeldForm>[0] & { branchId: string } };

/** Only what the API accepts: no empty lines, and no fields without a value. */
export function toHeldForm(
  form: Omit<HeldCartInput["form"], "taxRate" | "customerId"> & { taxRate?: string | null; customerId?: string },
): HeldCartInput["form"] {
  return {
    orderNumber: form.orderNumber,
    status: form.status,
    customerId: form.customerId || undefined,
    customerName: form.customerName?.slice(0, 200) || undefined,
    paymentMethod: form.paymentMethod,
    splitPayment: form.splitPayment,
    secondaryPaymentMethod: form.secondaryPaymentMethod,
    secondaryPaymentAmount: form.secondaryPaymentAmount,
    discountAmount: form.discountAmount,
    taxRate: form.taxRate ?? undefined,
    promoCode: form.promoCode,
    pointsToRedeem: form.pointsToRedeem,
    giftCardCode: form.giftCardCode,
    lines: form.lines.filter((line) => line.productId).map(({ productId, quantity }) => ({ productId, quantity })),
  };
}

function readLegacyCarts(): LegacyCart[] {
  try {
    const carts: unknown = JSON.parse(window.localStorage.getItem(LEGACY_KEY) ?? "[]");
    return Array.isArray(carts) ? carts : [];
  } catch {
    return [];
  }
}

/** Moves the carts of this browser to the server. One that fails stays for the next visit. */
async function uploadLegacyCarts(accessToken: string) {
  const carts = readLegacyCarts();
  if (!carts.length) return false;
  // Taken out first, so a second run at the same time does not send them again.
  window.localStorage.removeItem(LEGACY_KEY);
  const failed: LegacyCart[] = [];
  for (const cart of carts) {
    try {
      // Older carts have the name of the customer only in their label.
      const customerName = cart.form.customerName ?? (cart.form.customerId ? cart.label.split(" · ")[0] : "");
      await api.holdCart(accessToken, {
        branchId: cart.form.branchId,
        label: cart.label.slice(0, 300),
        form: toHeldForm({ ...cart.form, customerName }),
      });
    } catch {
      failed.push(cart);
    }
  }
  if (failed.length) window.localStorage.setItem(LEGACY_KEY, JSON.stringify(failed));
  return failed.length < carts.length;
}

/** The carts that any register of the store put aside. */
export function useHeldCarts(storeId?: string) {
  const { auth } = useAuth();
  const { revisions } = useLiveEvents();
  const accessToken = auth?.accessToken;
  const [isBusy, setIsBusy] = useState(false);
  const load = useCallback(
    async (token: string) => (storeId ? api.heldCarts(token, { storeId, limit: 100 }) : []),
    [storeId],
  );
  const { data, error, reload } = useApiResource(load, revisions.HELD_CARTS_CHANGED);

  useEffect(() => {
    if (!accessToken) return;
    void uploadLegacyCarts(accessToken).then((uploaded) => {
      if (!uploaded) return;
      clearResourceCache("/held-carts");
      reload();
    });
  }, [accessToken, reload]);

  async function change<T>(action: (token: string) => Promise<T>): Promise<T | null> {
    if (!accessToken || isBusy) return null;
    setIsBusy(true);
    try {
      return await action(accessToken);
    } finally {
      // Also after a failure: another register may have taken the cart.
      clearResourceCache("/held-carts");
      reload();
      setIsBusy(false);
    }
  }

  return {
    carts: data ?? [],
    error,
    isBusy,
    hold: (input: HeldCartInput) => change((token) => api.holdCart(token, input)),
    /** Removes the cart from the server, to resume or to delete it. */
    take: (id: string) => change((token) => api.takeHeldCart(token, id)),
  };
}

export function isCartGone(failure: unknown) {
  return failure instanceof ApiError && failure.status === 404;
}
