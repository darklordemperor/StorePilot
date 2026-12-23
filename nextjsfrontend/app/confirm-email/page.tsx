"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { authHeroCards, AuthPageShell } from "@/components/auth-page-shell";
import { usePreferences } from "@/components/app-preferences-provider";
import { api, ApiError } from "@/lib/api";

export default function ConfirmEmailPage() {
  const router = useRouter();
  const { t } = usePreferences();
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<ApiError | string>("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (confirmed) {
      router.push("/login");
      return;
    }
    setError("");
    setIsSubmitting(true);
    try {
      // The emailed link keeps the token after #, which browsers do not send to servers.
      const token = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
      await api.confirmEmail(token);
      window.history.replaceState(null, "", window.location.pathname);
      setConfirmed(true);
    } catch (failure) {
      const invalidLink = failure instanceof ApiError && failure.code === "CONFIRMATION_LINK_INVALID";
      setError(invalidLink ? t("confirmationLinkInvalid") : failure instanceof ApiError ? failure : t("requestFailed"));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthPageShell
      heroTitle={t("loginHeroTitle")}
      heroDescription={t("loginHeroDescription")}
      heroCards={authHeroCards}
      formTitle={t("confirmEmail")}
      submitLabel={t(isSubmitting ? "loading" : confirmed ? "signIn" : "confirmEmail")}
      isSubmitting={isSubmitting}
      error={error}
      onSubmit={onSubmit}
      footer={<Link href="/login" className="font-semibold text-foreground">{t("backToSignIn")}</Link>}
    >
      {confirmed ? null : <p className="mt-3 text-sm text-foreground-secondary">{t("confirmEmailHelp")}</p>}
      <p role="status" className={confirmed ? "mt-6 text-sm font-medium text-success" : ""}>{confirmed ? t("emailConfirmed") : ""}</p>
    </AuthPageShell>
  );
}
