"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { authInputClass, AuthPageShell } from "@/components/auth-page-shell";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { ApiError } from "@/lib/api";
import type { Role } from "@/lib/auth";

// Display-only: registration no longer sends a role (the API assigns STAFF).
const roles: Role[] = ["OWNER", "MANAGER", "STAFF"];
const heroCards = roles.map((item) => ({ heading: item, subheading: "Role access" }));

export default function RegisterPage() {
  const router = useRouter();
  const { register } = useAuth();
  const { t } = usePreferences();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<ApiError | string>("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);

    try {
      await register({ name, email, password });
      router.push("/dashboard");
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
      heroCards={heroCards}
      formTitle={t("register")}
      submitLabel={isSubmitting ? t("creatingAccount") : t("createAccount")}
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
    </AuthPageShell>
  );
}
