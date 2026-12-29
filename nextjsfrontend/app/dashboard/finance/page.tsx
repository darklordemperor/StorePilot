"use client";

import { useCallback, useState } from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import { DashboardShell } from "@/components/dashboard-shell";
import { Section, PaginationBar } from "@/components/dashboard-ui";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { api, type FinanceFinding } from "@/lib/api";
import { canManage } from "@/lib/roles";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import { translations, type TranslationKey } from "@/lib/i18n";

const input =
  "mt-1 block w-full min-w-0 rounded-md border border-ui-border bg-surface px-3 py-2 text-sm text-foreground";
const button =
  "inline-flex items-center justify-center gap-2 rounded-md border border-ui-border px-4 py-2 text-sm font-semibold hover:underline disabled:opacity-50";
const label = "text-sm text-foreground-secondary";
const exact = (value: string | null) =>
  value?.replace(/(\.\d{2})0+$/, "$1") ?? "—";

function useTimestamp() {
  const { language } = usePreferences();
  const { timezone } = useStoreContext();
  return (value: string) =>
    new Date(value).toLocaleString(language === "th" ? "th-TH" : "en-GB", {
      timeZone: timezone,
      dateStyle: "medium",
      timeStyle: "short",
    });
}

function Values({
  record,
}: {
  record: Pick<FinanceFinding, "actual" | "expected">;
}) {
  const { t } = usePreferences();
  return (
    <dl className="grid grid-cols-2 gap-3 text-sm tabular-nums">
      {(["expected", "actual"] as const).map((key) => (
        <div key={key}>
          <dt className={label}>
            {t(key === "expected" ? "finExpected" : "finActual")}
          </dt>
          <dd className="font-semibold break-all">{exact(record[key])}</dd>
        </div>
      ))}
    </dl>
  );
}

function Evidence({
  id,
  storeId,
  refresh,
}: {
  id: string;
  storeId: string;
  refresh: () => void;
}) {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const stamp = useTimestamp();
  const [page, setPage] = useState(1);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const load = useCallback(
    (token: string) => api.financeDetail(token, storeId, id, page),
    [storeId, id, page],
  );
  const { data, error, reload } = useApiResource(load);
  async function save() {
    if (!data || !auth || saving || !note.trim()) return;
    setSaving(true);
    setFailed(false);
    try {
      await api.reviewFinance(
        auth.accessToken,
        storeId,
        id,
        data.version,
        note.trim(),
      );
      clearResourceCache("/finance");
      setNote("");
      setPage(1);
      reload();
      refresh();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  if (error)
    return (
      <button className={button} onClick={reload}>
        {t("finError")}
      </button>
    );
  if (!data) return <p role="status">{t("finLoading")}</p>;
  return (
    <div className="grid gap-5 border-t border-ui-border bg-background p-5 md:grid-cols-2">
      <div className="space-y-3">
        <h3 className="font-bold">{t("finDetail")}</h3>
        <p className={label}>
          {t("finId")} <code className="break-all">{data.subject}</code>
        </p>
        <Values record={data} />
        {!data.reviewedAt && !data.clearedAt && (
          <>
            <label className="block text-sm">
              {t("finNote")}
              <textarea
                className={input}
                maxLength={500}
                value={note}
                rows={3}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <button
              className={button}
              disabled={saving || !note.trim()}
              onClick={save}
            >
              {t("finReview")}
            </button>
            {failed && <p role="alert">{t("finChanged")}</p>}
          </>
        )}
      </div>
      <div>
        <h3 className="font-bold">{t("finHistory")}</h3>
        {!data.reviews.length && <p className={label}>{t("finNoHistory")}</p>}
        {data.reviews.map((review) => (
          <article key={review.id} className="border-b border-ui-border py-3">
            <p className={label}>
              {stamp(review.createdAt)} ·{" "}
              <code className="break-all">{review.actorId}</code>
            </p>
            <p className="my-2 whitespace-pre-wrap break-words">
              {review.note}
            </p>
            <Values record={review} />
          </article>
        ))}
        {(page > 1 || data.hasNext) && (
          <PaginationBar
            ariaLabel={t("finHistory")}
            page={page}
            hasPrevious={page > 1}
            hasNext={data.hasNext}
            onPrevious={() => setPage(page - 1)}
            onNext={() => setPage(page + 1)}
          />
        )}
      </div>
    </div>
  );
}

function Findings({ storeId }: { storeId: string }) {
  const { t } = usePreferences();
  const stamp = useTimestamp();
  const [branch, setBranch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [selected, select] = useState("");
  const invalid = Boolean(from && to && from > to);
  const load = useCallback(
    async (token: string) => {
      if (invalid) return null;
      const [report, branches] = await Promise.all([
        api.finance(token, storeId, branch, from, to, page),
        api.branches(token),
      ]);
      return {
        ...report,
        branches: branches.filter((b) => b.storeId === storeId),
      };
    },
    [storeId, branch, from, to, page, invalid],
  );
  const { data, error, isLoading, reload } = useApiResource(load);
  const change = (set: (value: string) => void) => (value: string) => {
    set(value);
    setPage(1);
    select("");
  };
  const scan = data?.scan;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 rounded-lg border border-ui-border bg-surface p-5 sm:grid-cols-[1fr_1fr_auto] sm:items-center">
        <div>
          <p className={label}>{t("finTotal")}</p>
          <strong className="text-3xl tabular-nums">
            {scan?.driftCount ?? "—"}
          </strong>
        </div>
        <div>
          <p className={label}>{t("finLast")}</p>
          <p className="font-semibold">
            {scan ? stamp(scan.lastSuccess) : data ? t("finPending") : "—"}
          </p>
        </div>
        <button
          disabled={isLoading}
          className={button}
          onClick={() => {
            select("");
            reload();
          }}
        >
          <RefreshCw size={16} />
          {t("finRefresh")}
        </button>
        {scan?.truncated && (
          <p className="sm:col-span-3" role="status">
            {t("finLimited")}
          </p>
        )}
      </div>
      <Section title={t("finList")}>
        <div className="grid gap-3 p-4 md:grid-cols-[2fr_1fr_1fr]">
          <label className={label}>
            {t("finBranch")}
            <select
              className={input}
              value={branch}
              onChange={(e) => change(setBranch)(e.target.value)}
            >
              <option value="">{t("finAll")}</option>
              {data?.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            {t("finFrom")}
            <input
              className={input}
              type="date"
              value={from}
              onChange={(e) => change(setFrom)(e.target.value)}
            />
          </label>
          <label className={label}>
            {t("finTo")}
            <input
              className={input}
              type="date"
              value={to}
              onChange={(e) => change(setTo)(e.target.value)}
            />
          </label>
        </div>
        {invalid ? (
          <p className="p-5" role="alert">
            {t("finDates")}
          </p>
        ) : error ? (
          <p className="p-5" role="alert">
            {t("finError")}
          </p>
        ) : isLoading ? (
          <p className="p-5" role="status">
            {t("finLoading")}
          </p>
        ) : !data?.items.length ? (
          <p className="p-5">{t("finEmpty")}</p>
        ) : null}
        {data?.items.map((item) => {
          const open = selected === item.id;
          const name = Object.hasOwn(translations.en, item.code)
            ? t(item.code as TranslationKey)
            : item.code;
          return (
            <div className="border-t border-ui-border" key={item.id}>
              <button
                className="flex w-full items-center gap-4 px-5 py-4 text-left hover:bg-background"
                aria-expanded={open}
                onClick={() => select(open ? "" : item.id)}
              >
                <span className="min-w-0 flex-1">
                  <strong>{name}</strong>
                  <span className={"mt-1 block break-words " + label}>
                    {item.branchId
                      ? (data.branches.find((b) => b.id === item.branchId)
                          ?.name ?? item.branchId)
                      : t("finWhole")}{" "}
                    · {t("finLastSeen")} {stamp(item.lastSeen)}
                  </span>
                </span>
                <span className="rounded-md border border-ui-border px-2 py-1 text-xs font-semibold">
                  {t(
                    item.clearedAt
                      ? "finStatusClear"
                      : item.reviewedAt
                        ? "finStatusDone"
                        : "finStatusOpen",
                  )}
                </span>
                <ChevronDown size={16} className={open ? "rotate-180" : ""} />
              </button>
              {open && (
                <Evidence id={item.id} storeId={storeId} refresh={reload} />
              )}
            </div>
          );
        })}
        {(page > 1 || data?.hasNext) && (
          <PaginationBar
            ariaLabel={t("finList")}
            page={page}
            hasPrevious={page > 1}
            hasNext={!!data?.hasNext}
            onPrevious={() => {
              select("");
              setPage(page - 1);
            }}
            onNext={() => {
              select("");
              setPage(page + 1);
            }}
          />
        )}
      </Section>
    </div>
  );
}

export default function FinancePage() {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const { activeStoreId } = useStoreContext();
  return (
    <DashboardShell title={t("financeTitle")} description={t("financeIntro")}>
      {!canManage(auth?.user.role) ? (
        <p>{t("finForbidden")}</p>
      ) : activeStoreId ? (
        <Findings key={activeStoreId} storeId={activeStoreId} />
      ) : (
        <p>{t("finStore")}</p>
      )}
    </DashboardShell>
  );
}
