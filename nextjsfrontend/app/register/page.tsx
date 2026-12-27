"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { authInputClass, AuthPageShell } from "@/components/auth-page-shell";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { ResendConfirmation } from "@/components/resend-confirmation";
import { ApiError } from "@/lib/api";
import type { Role } from "@/lib/auth";
import { roleLabels } from "@/lib/i18n";

// Display-only: registration no longer sends a role (the API assigns STAFF).
const roles: Role[] = ["OWNER", "MANAGER", "STAFF"];

export default function RegisterPage() {
  const router = useRouter();
  const { register } = useAuth();
  const { t } = usePreferences();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [emailSent, setEmailSent] = useState(false);
  const [error, setError] = useState<ApiError | string>("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (emailSent) {
      router.push("/login");
      return;
    }
    setError("");
    setIsSubmitting(true);

    try {
      const { confirmationRequired } = await register({ name, email, password });
      if (confirmationRequired) setEmailSent(true);
      else router.push("/dashboard");
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthPageShell
      heroTitle={t("registerHeroTitle")}
      heroDescription={t("registerHeroDescription")}
      heroCards={roles.map((role) => ({ heading: t(roleLabels[role]), subheading: t("roleAccess") }))}
      formTitle={t("register")}
      submitLabel={isSubmitting ? t("creatingAccount") : t(emailSent ? "signIn" : "createAccount")}
      isSubmitting={isSubmitting}
      error={error}
      onSubmit={onSubmit}
      wide
      footer={
        <>
          {t("alreadyRegistered")}{" "}
          <Link href="/login" className="font-semibold text-foreground">
            {t("login")}
          </Link>
        </>
      }
    >
      <p role="status" className={emailSent ? "mt-6 text-sm font-medium text-success" : ""}>{emailSent ? t("confirmationSent") : ""}</p>
      {emailSent ? <ResendConfirmation email={email} /> : (
        <>
          <label className="mt-8 block text-sm font-semibold text-foreground-secondary">
            {t("name")}
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              className={authInputClass}
            />
          </label>

          <label className="mt-5 block text-sm font-semibold text-foreground-secondary">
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
        </>
      )}
    </AuthPageShell>
  );
}
