"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { authHeroCards, authInputClass, AuthPageShell } from "@/components/auth-page-shell";
import { usePreferences } from "@/components/app-preferences-provider";
import { api, ApiError } from "@/lib/api";

export default function ResetPasswordPage() {
  const router = useRouter();
  const { t } = usePreferences();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<ApiError | string>("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saved) {
      router.push("/login");
      return;
    }
    if (password !== confirmation) {
      setError(t("passwordsDoNotMatch"));
      return;
    }
    setError("");
    setIsSubmitting(true);
    try {
      // The emailed link keeps the token after #, which browsers do not send to servers.
      const token = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
      await api.resetPassword({ token, newPassword: password });
      window.history.replaceState(null, "", window.location.pathname);
      setSaved(true);
    } catch (failure) {
      const invalidLink = failure instanceof ApiError && failure.code === "RESET_LINK_INVALID";
      setError(invalidLink ? t("resetLinkInvalid") : failure instanceof ApiError ? failure : t("requestFailed"));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthPageShell
      heroTitle={t("loginHeroTitle")}
      heroDescription={t("loginHeroDescription")}
      heroCards={authHeroCards}
      formTitle={t("resetPassword")}
      submitLabel={t(isSubmitting ? "loading" : saved ? "signIn" : "saveNewPassword")}
      isSubmitting={isSubmitting}
      error={error}
      onSubmit={onSubmit}
      footer={<Link href="/forgot-password" className="font-semibold text-foreground">{t("requestNewLink")}</Link>}
    >
      <p role="status" className={saved ? "mt-6 text-sm font-medium text-success" : ""}>{saved ? t("passwordResetDone") : ""}</p>
      {saved ? null : (
        <>
          <label className="mt-8 block text-sm font-semibold text-foreground-secondary">
            {t("newPassword")}
            <input
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              className={authInputClass}
            />
          </label>
          <label className="mt-5 block text-sm font-semibold text-foreground-secondary">
            {t("confirmNewPassword")}
            <input
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              className={authInputClass}
            />
          </label>
        </>
      )}
    </AuthPageShell>
  );
}
