"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useApiResource } from "@/lib/use-api-resource";

/** Asks the API what a promo code takes off this subtotal, once typing pauses. */
export function usePromoDiscount(storeId: string | undefined, code: string, subtotal: number) {
  const wanted = storeId && code && subtotal > 0 ? JSON.stringify({ storeId, code, subtotal }) : "";
  const [asked, setAsked] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setAsked(wanted), 300);
    return () => clearTimeout(timer);
  }, [wanted]);

  const load = useCallback(
    async (accessToken: string) =>
      asked ? api.validatePromoCode(accessToken, JSON.parse(asked) as { storeId: string; code: string; subtotal: number }) : null,
    [asked],
  );
  const { data, error, isLoading } = useApiResource(load);
  const isChecking = Boolean(wanted) && (wanted !== asked || isLoading);
  const isAnswered = Boolean(wanted) && !isChecking;
  return {
    discount: isAnswered ? Number(data?.discountAmount ?? 0) : 0,
    isChecking,
    error: isAnswered ? error : null,
  };
}
