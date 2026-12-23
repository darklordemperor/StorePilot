"use client";

import Link from "next/link";
import { type FormEvent, useState } from "react";
import { authHeroCards, authInputClass, AuthPageShell } from "@/components/auth-page-shell";
import { usePreferences } from "@/components/app-preferences-provider";
import { api, ApiError } from "@/lib/api";

export default function ForgotPasswordPage() {
  const { t } = usePreferences();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<ApiError | string>("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSent(false);
    setIsSubmitting(true);
    try {
      await api.forgotPassword(email);
      setSent(true);
    } catch (failure) {
      const cannotEmail = failure instanceof ApiError && failure.code === "EMAIL_NOT_CONFIGURED";
      setError(cannotEmail ? t("resetEmailUnavailable") : failure instanceof ApiError ? failure : t("requestFailed"));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthPageShell
      heroTitle={t("loginHeroTitle")}
      heroDescription={t("loginHeroDescription")}
      heroCards={authHeroCards}
      formTitle={t("forgotPassword")}
      submitLabel={t(isSubmitting ? "loading" : "sendResetLink")}
      isSubmitting={isSubmitting}
      error={error}
      onSubmit={onSubmit}
      footer={<Link href="/login" className="font-semibold text-foreground">{t("backToSignIn")}</Link>}
    >
      <p className="mt-3 text-sm text-foreground-secondary">{t("forgotPasswordHelp")}</p>
      <label className="mt-6 block text-sm font-semibold text-foreground-secondary">
        {t("email")}
        <input
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          type="email"
          autoComplete="email"
          required
          className={authInputClass}
        />
      </label>
      <p role="status" className={sent ? "mt-4 text-sm font-medium text-success" : ""}>{sent ? t("resetLinkSent") : ""}</p>
    </AuthPageShell>
  );
}
