"use client";

import { BarChart3 } from "lucide-react";
import Link from "next/link";
import type { FormEvent, ReactNode } from "react";
import { AppChromeControls } from "@/components/app-chrome-controls";
import { usePreferences } from "@/components/app-preferences-provider";
import { RequestErrorNotice } from "@/components/request-error-notice";
import type { ApiError } from "@/lib/api";

export const authInputClass =
  "mt-2 h-11 w-full rounded-lg border border-control-border bg-surface placeholder:text-foreground-muted px-3 text-foreground shadow-ui-field outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/20";

export function AuthPageShell({
  heroTitle,
  heroDescription,
  heroCards,
  formTitle,
  submitLabel,
  isSubmitting,
  error,
  onSubmit,
  footer,
  wide = false,
  children,
}: {
  heroTitle: string;
  heroDescription: string;
  /** What the app does, unless the page has something to say itself. */
  heroCards?: Array<{ heading: string; subheading: string }>;
  formTitle: string;
  submitLabel: string;
  isSubmitting: boolean;
  error: ApiError | string;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  footer: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  const { t } = usePreferences();
  const cards = heroCards ?? [
    { heading: t("products"), subheading: t("homeProducts") },
    { heading: t("inventory"), subheading: t("homeInventory") },
    { heading: t("salesOrders"), subheading: t("homeSales") },
  ];

  return (
    <main
      className={`grid min-h-screen bg-background text-foreground ${
        wide ? "lg:grid-cols-[1fr_520px]" : "lg:grid-cols-[1fr_480px]"
      }`}
    >
      <AppChromeControls className="fixed right-4 top-4 z-20 sm:right-6 sm:top-6" />
      <section className="hidden content-center overflow-hidden auth-hero px-12 lg:grid">
        <div className="max-w-xl">
          <div className="mb-8 flex h-11 w-11 items-center justify-center rounded-lg bg-white text-slate-950 shadow-ui-control">
            <BarChart3 size={20} />
          </div>
          <h1 className="text-5xl font-bold leading-tight">{heroTitle}</h1>
          <p className="mt-5 text-lg leading-8 text-auth-hero-muted">{heroDescription}</p>
          <div className="mt-10 grid grid-cols-3 gap-3">
            {cards.map((card) => (
              <div key={card.heading} className="rounded-lg border border-white/10 bg-white/5 p-4">
                <div className="text-sm font-semibold">{card.heading}</div>
                <div className="mt-1 text-xs font-medium text-auth-hero-muted">{card.subheading}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="flex items-center justify-center px-4 py-10 sm:px-6">
        <form
          onSubmit={onSubmit}
          className="w-full max-w-md rounded-lg border border-ui-border/80 bg-surface p-6 shadow-ui-feature sm:p-8"
        >
          <Link href="/" className="flex items-center gap-3 text-lg font-semibold">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <BarChart3 size={18} />
            </span>
            StorePilot
          </Link>
          <h2 className="mt-8 text-3xl font-bold">{formTitle}</h2>

          {children}

          <RequestErrorNotice
            error={error}
            className="mt-4 rounded-lg bg-danger-surface px-3 py-2 text-sm font-medium text-danger"
          />

          <button
            type="submit"
            disabled={isSubmitting}
            className="mt-7 h-11 w-full rounded-lg bg-primary font-bold text-primary-foreground ui-primary-depth transition enabled:hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitLabel}
          </button>

          <p className="mt-5 text-sm text-foreground-secondary">{footer}</p>
        </form>
      </section>
    </main>
  );
}
