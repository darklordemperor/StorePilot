"use client";

import { type FormEvent, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError, type SalesOrderDetail } from "@/lib/api";
import { orderFieldClass, orderSecondaryButton } from "./order-items-editor";

/** Adds or replaces the gift card that pays for a saved draft. */
export function DraftGiftCardForm({ order, onSaved, onBusyChange }: {
  order: SalesOrderDetail;
  onSaved: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | string>("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || busy || !code.trim()) return;
    setError("");
    setBusy(true);
    onBusyChange(true);
    try {
      await api.updateSalesOrder(auth.accessToken, order.id, { giftCardCode: code.trim() });
      onSaved();
    } catch (failure) {
      setError(failure instanceof ApiError ? failure : t("requestFailed"));
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  }

  return (
    <Section title={t("draftGiftCard")}>
      <form aria-label={t("draftGiftCard")} onSubmit={submit} className="space-y-3">
        <p className={`text-sm ${order.giftCardId ? "text-foreground-secondary" : "font-semibold text-danger"}`}>
          {t(order.giftCardId ? "draftGiftCardSaved" : "draftGiftCardNeeded")}
        </p>
        <label className="block text-sm font-semibold text-foreground-secondary">
          {t("giftCardCode")}
          <input
            type="text"
            required
            maxLength={60}
            autoComplete="off"
            disabled={busy}
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
            placeholder="GC-VIP-100"
            className={`${orderFieldClass} font-mono placeholder:text-foreground-muted`}
          />
        </label>
        <RequestErrorNotice error={error} />
        <button type="submit" disabled={busy || !code.trim()} className={orderSecondaryButton}>
          {t(busy ? "loading" : "saveGiftCard")}
        </button>
      </form>
    </Section>
  );
}
