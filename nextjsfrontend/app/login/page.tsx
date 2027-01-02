"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { authInputClass, AuthPageShell } from "@/components/auth-page-shell";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { ResendConfirmation } from "@/components/resend-confirmation";
import { ApiError } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const { login, expired } = useAuth();
  const { t } = usePreferences();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [needsTotp, setNeedsTotp] = useState(false);
  const [error, setError] = useState<ApiError | string>("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);

    try {
      const destination = await login({
        email,
        password,
        totpCode: totpCode.trim() || undefined,
      });
      router.push(destination);
    } catch (err) {
      if (err instanceof ApiError && /two-factor/i.test(err.message)) {
        setNeedsTotp(true);
      }
      const code = err instanceof ApiError ? err.code : undefined;
      setUnconfirmed(code === "EMAIL_NOT_CONFIRMED");
      if (code === "SIGN_IN_LOCKED") setError(t("signInLocked"));
      else if (code === "EMAIL_NOT_CONFIRMED") setError(t("emailNotConfirmed"));
      else setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthPageShell
      heroTitle={t("loginHeroTitle")}
      heroDescription={t("loginHeroDescription")}
      formTitle={t("login")}
      submitLabel={isSubmitting ? t("signingIn") : t("signIn")}
      isSubmitting={isSubmitting}
      error={error}
      onSubmit={onSubmit}
      footer={
        <>
          {t("needAccount")}{" "}
          <Link href="/register" className="font-semibold text-foreground">
            {t("register")}
          </Link>
        </>
      }
    >
      {expired && <p role="status" className="mt-4 text-sm">{t("sessionExpired")}</p>}
      <label className="mt-8 block text-sm font-semibold text-foreground-secondary">
        {t("email")}
        <input
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          type="email"
          required
          className={authInputClass}
        />
      </label>

      <label className="mt-5 block text-sm font-semibold text-foreground-secondary">
        {t("password")}
        <input
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          type="password"
          required
          minLength={8}
          className={authInputClass}
        />
      </label>

      <Link href="/forgot-password" className="mt-3 inline-block text-sm font-semibold text-primary">
        {t("forgotPassword")}
      </Link>

      {needsTotp ? (
        <label className="mt-5 block text-sm font-semibold text-foreground-secondary">
          {t("twoFactorOrRecoveryCode")}
          <input
            value={totpCode}
            onChange={(event) => setTotpCode(event.target.value)}
            type="text"
            autoComplete="one-time-code"
            placeholder="123456"
            required
            maxLength={24}
            className={authInputClass}
          />
        </label>
      ) : null}

      {unconfirmed ? <ResendConfirmation email={email} /> : null}
    </AuthPageShell>
  );
}
