"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { authInputClass, AuthPageShell } from "@/components/auth-page-shell";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { ApiError } from "@/lib/api";

const heroCards = [
  { heading: "98%", subheading: "Inventory", tabular: true },
  { heading: "24h", subheading: "Orders", tabular: true },
  { heading: "12", subheading: "Branches", tabular: true },
];

export default function LoginPage() {
  const router = useRouter();
  const { login } = useAuth();
  const { t } = usePreferences();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [needsTotp, setNeedsTotp] = useState(false);
  const [error, setError] = useState<ApiError | string>("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);

    try {
      await login({
        email,
        password,
        totpCode: totpCode.trim() || undefined,
      });
      router.push("/dashboard");
    } catch (err) {
      if (err instanceof ApiError && /two-factor/i.test(err.message)) {
        setNeedsTotp(true);
      }
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthPageShell
      heroTitle={t("loginHeroTitle")}
      heroDescription={t("loginHeroDescription")}
      heroCards={heroCards}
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

      {needsTotp ? (
        <label className="mt-5 block text-sm font-semibold text-foreground-secondary">
          {t("twoFactorCode")}
          <input
            value={totpCode}
            onChange={(event) => setTotpCode(event.target.value)}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="123456"
            required
            maxLength={6}
            className={authInputClass}
          />
        </label>
      ) : null}
    </AuthPageShell>
  );
}
