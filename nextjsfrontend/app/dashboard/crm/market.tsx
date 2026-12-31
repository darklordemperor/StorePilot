"use client";
import { createSubmissionGate } from "@/lib/form-lifecycle";
import { useCallback, useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { api, type Offer, type OfferPreview } from "@/lib/api";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
const panel =
  "min-w-0 space-y-3 rounded-xl border border-ui-border bg-surface p-4 text-sm";
const button =
  "rounded-md border border-ui-border px-3 py-2 font-semibold disabled:opacity-50";
const primary = button + " bg-teal-800 text-white";
const field =
  "mt-1 block min-w-0 w-full rounded-md border border-ui-border bg-surface p-2";
const local = (timestamp: string) => new Date(timestamp).toLocaleString();
function Row({ label, value }: { label: string; value: string | number }) {
  return (
    <p className="flex flex-wrap justify-between gap-2">
      <span className="text-foreground-secondary">{label}</span>
      <strong className="tabular-nums">{value}</strong>
    </p>
  );
}
export function BenefitsPanel({
  store,
  id,
  refresh,
}: {
  store: string;
  id: string;
  refresh: () => void;
}) {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const [action, setAction] = useState<"expire" | "consent" | null>(null);
  const [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const load = useCallback(
    (token: string) => api.benefits(token, store, id),
    [store, id],
  );
  const { data, error, reload } = useApiResource(load);
  const [submission] = useState(createSubmissionGate);
  async function submit() {
    if (!auth || !data || busy || !action || !submission.enter()) return;
    setBusy(true);
    setFailed(false);
    try {
      await api.membership(auth.accessToken, {
        storeId: store,
        customerId: id,
        ...(action === "expire"
          ? { expected: data.expirable }
          : { enabled: !data.marketingOptIn }),
      });
      clearResourceCache("/crm", "/customers");
      refresh();
    } catch {
      setFailed(true);
    } finally {
      setAction(null);
      submission.release();
      setBusy(false);
      reload();
    }
  }
  if (error) return <button onClick={reload}>{t("biRetry")}</button>;
  if (!data) return <p>{t("finLoading")}</p>;
  const consent = t(data.marketingOptIn ? "mkRevoke" : "mkAllow");
  return (
    <div className={panel}>
      <h4 className="font-semibold">{t("mkBenefits")}</h4>
      <Row label={t("mkTier")} value={data.tier} />
      <Row label={t("mkLiability")} value={data.liability} />
      <Row
        label={t("mkRedeem")}
        value={data.redemption === null ? "—" : data.redemption + "%"}
      />
      <Row label={t("mkDue")} value={data.due ? local(data.due) : "—"} />
      {failed && <p role="alert">{t("mkRetry")}</p>}
      {action ? (
        <div className="flex flex-wrap items-center gap-2">
          <strong>
            {action === "expire"
              ? t("mkExpire") + " · " + data.expirable
              : consent}
          </strong>
          <button
            disabled={busy}
            className={button}
            onClick={() => setAction(null)}
          >
            {t("cancel")}
          </button>
          <button disabled={busy} className={primary} onClick={submit}>
            {t("mkConfirm")}
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button className={button} onClick={() => setAction("consent")}>
            {consent}
          </button>
          {data.expirable > 0 && (
            <button className={button} onClick={() => setAction("expire")}>
              {t("mkExpire")} · {data.expirable}
            </button>
          )}
        </div>
      )}
      {data.offers.length > 0 && <h4>{t("mkOnly")}</h4>}
      {data.offers.map((o) => (
        <p className="break-all" key={o.code}>
          <strong>{o.code}</strong> · {o.value} · {local(o.startsAt)} –{" "}
          {local(o.expiresAt)}
        </p>
      ))}
      <h4 className="font-semibold">{t("mkCross")}</h4>
      {data.complements.length ? <p>{t("mkStats")}</p> : "—"}
      {data.complements.map((p) => (
        <Row
          key={p.sku}
          label={p.anchor + " → " + p.sku}
          value={[p.support, p.confidence, p.lift].join(" / ")}
        />
      ))}
      <h4 className="font-semibold">{t("mkUp")}</h4>
      {!data.alternatives.length && "—"}
      {data.alternatives.map((p) => (
        <Row
          key={p.anchor + p.sku}
          label={p.anchor + " → " + p.sku}
          value={p.price}
        />
      ))}
    </div>
  );
}

function CampaignList({ store }: { store: string }) {
  const { t } = usePreferences();
  const [page, setPage] = useState(1);
  const load = useCallback(
    (token: string) => api.campaigns(token, store, page),
    [store, page],
  );
  const { data, error, reload } = useApiResource(load);
  if (error) return <button onClick={reload}>{t("biRetry")}</button>;
  if (!data) return <p>{t("finLoading")}</p>;
  return (
    <>
      {data.items.map(({ id, name, startsAt, endsAt, metrics: m }) => (
        <article key={id} className="space-y-2 border-t border-ui-border pt-3">
          <h3 className="break-words font-semibold">{name}</h3>
          <p>
            {local(startsAt)} – {local(endsAt)}
          </p>
          {new Date(endsAt) > new Date() && (
            <p className="text-foreground-secondary">{t("mkProvisional")}</p>
          )}
          {m && (
            <>
              {(
                [
                  ["mkTreat", m.treatment],
                  ["mkControl", m.control],
                ] as const
              ).map(([label, arm]) => (
                <Row
                  key={label}
                  label={t(label)}
                  value={
                    arm.buyers +
                    " / " +
                    arm.members +
                    " · " +
                    arm.conversion +
                    "%"
                  }
                />
              ))}
              <Row
                label={t("mkCI")}
                value={m.delta + " [" + m.low + ", " + m.high + "]"}
              />
              <Row label={t("mkSpend")} value={m.spend} />
              <Row label={t("mkLift")} value={m.revenueLift} />
              <Row label={t("mkGain")} value={m.profitLift} />
              <Row
                label={t("mkRoi")}
                value={m.roi === null ? "—" : m.roi + "%"}
              />
            </>
          )}
        </article>
      ))}
      <div className="flex gap-2">
        {page > 1 && (
          <button className={button} onClick={() => setPage(page - 1)}>
            {t("mkPrev")}
          </button>
        )}
        {data.hasNext && (
          <button className={button} onClick={() => setPage(page + 1)}>
            {t("mkNext")}
          </button>
        )}
      </div>
    </>
  );
}
export function Campaigns({ store }: { store: string }) {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const { currency } = useStoreContext();
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState<{ input: Offer; plan: OfferPreview }>();
  const [state, setState] = useState<"idle" | "busy" | "saved" | "error">(
    "idle",
  );
  const [version, setVersion] = useState(0);
  const [submission] = useState(createSubmissionGate);
  async function send(input: Offer, quote?: string) {
    if (!auth || state === "busy" || !submission.enter()) return;
    setState("busy");
    try {
      const plan = await api.planCampaign(auth.accessToken, input, quote);
      if (quote) {
        clearResourceCache("/promo-codes", "/crm");
        setVersion((n) => n + 1);
        setReview(undefined);
        setState("saved");
      } else {
        setReview({ input, plan });
        setState("idle");
      }
    } catch {
      setReview(undefined);
      setState("error");
    } finally {
      submission.release();
    }
  }
  function preview(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const read = (k: string) => String(form.get(k));
    void send({
      storeId: store,
      name: read("name"),
      segment: read("segment"),
      budget: Number(read("budget")),
      cost: Number(read("cost")),
      discount: Number(read("discount")),
      startsAt: new Date(read("startsAt")).toISOString(),
      endsAt: new Date(read("endsAt")).toISOString(),
    });
  }
  return (
    <details
      className={panel}
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        if (!e.currentTarget.open) setReview(undefined);
      }}
    >
      <summary className="cursor-pointer text-base font-semibold">
        {t("mkTitle")} · {currency}
      </summary>
      {open && (
        <>
          <p>{t("mkIntro")}</p>
          <form
            onSubmit={preview}
            onChange={() => {
              setReview(undefined);
              setState("idle");
            }}
          >
            <fieldset
              disabled={state === "busy"}
              className="grid min-w-0 items-end gap-3 md:grid-cols-2 lg:grid-cols-4"
            >
              <label>
                {t("mkName")}
                <input name="name" maxLength={80} className={field} required />
              </label>
              <label>
                {t("mkGroup")}
                <select className={field} name="segment">
                  <option value="ALL">{t("mkAll")}</option>
                  {(["ACTIVE", "CHAMPION", "AT_RISK", "DORMANT"] as const).map(
                    (s) => (
                      <option key={s} value={s}>
                        {t(`crm${s}`)}
                      </option>
                    ),
                  )}
                </select>
              </label>
              <label>
                {t("mkStart")}
                <input
                  type="datetime-local"
                  className={field}
                  name="startsAt"
                  required
                />
              </label>
              <label>
                {t("mkEnd")}
                <input
                  type="datetime-local"
                  className={field}
                  name="endsAt"
                  required
                />
              </label>
              {(
                [
                  ["budget", "mkBudget"],
                  ["cost", "mkCost"],
                  ["discount", "mkAmount"],
                ] as const
              ).map(([key, label]) => (
                <label key={key}>
                  {t(label)}
                  <input
                    name={key}
                    className={field}
                    type="number"
                    step="0.01"
                    defaultValue={key === "cost" ? 0 : undefined}
                    min={key === "cost" ? 0 : 0.01}
                    required
                  />
                </label>
              ))}
              <button className={primary}>{t("mkPreview")}</button>
            </fieldset>
          </form>
          {state === "error" && <p role="alert">{t("mkError")}</p>}
          {state === "saved" && <p role="status">{t("mkSuccess")}</p>}
          {review && (
            <div className="space-y-2 rounded-lg bg-surface-muted p-3">
              <Row label={t("mkEligible")} value={review.plan.eligible} />
              <Row label={t("mkTreat")} value={review.plan.treated} />
              <Row label={t("mkControl")} value={review.plan.control} />
              <Row label={t("mkReserve")} value={review.plan.reserved} />
              <button
                className={primary}
                disabled={state === "busy" || !review.plan.treated}
                onClick={() => send(review.input, review.plan.quote)}
              >
                {t("mkSave")}
              </button>
            </div>
          )}
          <CampaignList key={version} store={store} />
        </>
      )}
    </details>
  );
}
