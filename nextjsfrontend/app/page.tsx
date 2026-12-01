"use client";

import { BarChart3, Boxes, Building2, ReceiptText } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { AppChromeControls } from "@/components/app-chrome-controls";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";

const accountAction = "flex h-9 items-center justify-center rounded-md px-2 text-sm";
const secondaryAccountAction = `${accountAction} border border-ui-border bg-surface font-medium text-foreground-secondary shadow-ui-control hover:bg-surface-muted`;
const primaryAccountAction = `${accountAction} bg-selected font-semibold text-selected-foreground shadow-ui-control hover:bg-selected/75`;
const accountPlaceholder = "h-9 rounded-md bg-placeholder motion-safe:animate-pulse";
const workspaceAction = "rounded-md px-5 py-3 text-sm font-bold";

export default function Home() {
  const { auth, isLoading, logout } = useAuth();
  const { t } = usePreferences();

  return (
    <main className="flex min-h-screen flex-col bg-background text-foreground">
      <nav className="mx-auto grid w-full max-w-6xl grid-cols-[1fr_auto] items-center gap-3 px-6 py-5 sm:flex">
        <Link href="/" className="flex items-center gap-3 text-lg font-bold">
          <span className="flex h-9 w-9 items-center justify-center rounded-md bg-primary text-primary-foreground shadow-ui-control">
            <BarChart3 size={18} />
          </span>
          StorePilot
        </Link>
        <AppChromeControls className="sm:ml-auto" />
        <div aria-busy={isLoading} className="col-span-2 grid grid-cols-2 gap-3 text-center sm:w-56">
          {isLoading ? (
            <>
              <span aria-hidden="true" className={accountPlaceholder} />
              <span aria-hidden="true" className={accountPlaceholder} />
            </>
          ) : auth ? (
            <>
              <Link href="/dashboard" className={secondaryAccountAction}>
                {t("dashboard")}
              </Link>
              <button type="button" onClick={logout} className={primaryAccountAction}>
                {t("signOut")}
              </button>
            </>
          ) : (
            <>
              <Link href="/login" className={secondaryAccountAction}>
                {t("login")}
              </Link>
              <Link href="/register" className={primaryAccountAction}>
                {t("register")}
              </Link>
            </>
          )}
        </div>
        <span role="status" className="sr-only">{isLoading ? t("checkingSession") : ""}</span>
      </nav>

      <section className="mx-auto grid w-full max-w-6xl flex-1 content-center gap-8 px-6 py-12 lg:grid-cols-[1fr_420px] lg:items-center">
        <div>
          <p className="mb-4 text-sm font-semibold uppercase tracking-[0.2em] text-primary">
            {t("homeEyebrow")}
          </p>
          <h1 className="max-w-3xl text-5xl font-bold leading-tight text-foreground md:text-7xl">
            {t("homeTitle")}
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-8 text-foreground-secondary">{t("homeDescription")}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            {isLoading ? (
              <button type="button" disabled className={`${workspaceAction} bg-placeholder text-foreground-secondary`}>
                {t("openWorkspace")}
              </button>
            ) : (
              <Link href={auth ? "/dashboard" : "/register"} className={`${workspaceAction} ui-primary-depth bg-primary text-primary-foreground transition hover:bg-primary-hover`}>
                {t("openWorkspace")}
              </Link>
            )}
            <Link href="/login" className="rounded-md border border-ui-border bg-surface px-5 py-3 text-sm font-semibold text-foreground-secondary shadow-ui-control hover:bg-surface-muted">
              {t("signIn")}
            </Link>
          </div>
        </div>

        <div className="rounded-md border border-ui-border bg-surface p-5 shadow-ui-feature">
          <div className="grid gap-3">
            {([
              [t("products"), "284 active SKUs", PackageIcon],
              [t("branch"), "6 locations reporting", Building2],
              [t("inventory"), "98.1% count accuracy", Boxes],
              [t("salesOrders"), "$48.2k monthly revenue", ReceiptText],
            ] as Array<[string, string, LucideIcon | typeof PackageIcon]>).map(([label, value, Icon]) => (
              <div key={label as string} className="flex items-center gap-4 rounded-md border border-ui-border bg-surface p-4 shadow-ui-control">
                <div className="flex h-10 w-10 items-center justify-center rounded-md bg-selected text-selected-foreground">
                  <Icon size={18} />
                </div>
                <div>
                  <div className="font-semibold text-foreground">{label}</div>
                  <div className="text-sm text-foreground-secondary">{value}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}

function PackageIcon({ size }: { size: number }) {
  return <Boxes size={size} />;
}
