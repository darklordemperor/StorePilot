"use client";

import { BarChart3 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { AppChromeControls } from "@/components/app-chrome-controls";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ApiError } from "@/lib/api";
import type { Role } from "@/lib/auth";

// Display-only: registration no longer sends a role (the API assigns STAFF).
const roles: Role[] = ["OWNER", "MANAGER", "STAFF"];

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
    <main className="grid min-h-screen bg-background text-foreground lg:grid-cols-[1fr_520px]">
      <AppChromeControls className="fixed right-4 top-4 z-20 sm:right-6 sm:top-6" />
      <section className="hidden content-center overflow-hidden auth-hero px-12 lg:grid">
        <div className="max-w-xl">
          <div className="mb-8 flex h-11 w-11 items-center justify-center rounded-lg bg-white text-slate-950 shadow-ui-control">
            <BarChart3 size={20} />
          </div>
          <h1 className="text-5xl font-bold leading-tight">{t("registerHeroTitle")}</h1>
          <p className="mt-5 text-lg leading-8 text-auth-hero-muted">{t("registerHeroDescription")}</p>
          <div className="mt-10 grid grid-cols-3 gap-3">
            {roles.map((item) => (
              <div key={item} className="rounded-lg border border-white/10 bg-white/5 p-4">
                <div className="text-sm font-semibold">{item}</div>
                <div className="mt-1 text-xs font-medium text-auth-hero-muted">Role access</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="flex items-center justify-center px-4 py-10 sm:px-6">
        <form onSubmit={onSubmit} className="w-full max-w-md rounded-lg border border-ui-border/80 bg-surface p-6 shadow-ui-feature sm:p-8">
          <Link href="/" className="flex items-center gap-3 text-lg font-semibold">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <BarChart3 size={18} />
            </span>
            StorePilot
          </Link>
          <h2 className="mt-8 text-3xl font-bold">{t("register")}</h2>

          <label className="mt-8 block text-sm font-semibold text-foreground-secondary">
            {t("name")}
            <input value={name} onChange={(event) => setName(event.target.value)} className="mt-2 h-11 w-full rounded-lg border border-control-border bg-surface placeholder:text-foreground-muted px-3 text-foreground shadow-ui-field outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/20" />
          </label>

          <label className="mt-5 block text-sm font-semibold text-foreground-secondary">
            {t("email")}
            <input value={email} onChange={(event) => setEmail(event.target.value)} type="email" required className="mt-2 h-11 w-full rounded-lg border border-control-border bg-surface placeholder:text-foreground-muted px-3 text-foreground shadow-ui-field outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/20" />
          </label>

          <label className="mt-5 block text-sm font-semibold text-foreground-secondary">
            {t("password")}
            <input value={password} onChange={(event) => setPassword(event.target.value)} type="password" required minLength={8} className="mt-2 h-11 w-full rounded-lg border border-control-border bg-surface placeholder:text-foreground-muted px-3 text-foreground shadow-ui-field outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/20" />
          </label>

          <RequestErrorNotice error={error} className="mt-4 rounded-lg bg-danger-surface px-3 py-2 text-sm font-medium text-danger" />

          <button disabled={isSubmitting} className="mt-7 h-11 w-full rounded-lg bg-primary font-bold text-primary-foreground ui-primary-depth transition enabled:hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60">
            {isSubmitting ? t("creatingAccount") : t("createAccount")}
          </button>

          <p className="mt-5 text-sm text-foreground-secondary">
            {t("alreadyRegistered")} <Link href="/login" className="font-semibold text-foreground">{t("login")}</Link>
          </p>
        </form>
      </section>
    </main>
  );
}
