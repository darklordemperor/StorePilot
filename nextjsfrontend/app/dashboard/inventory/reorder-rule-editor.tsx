"use client";

import { type FormEvent, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { PageAction, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ResourceState } from "@/components/resource-state";
import { api, ApiError, type InventoryReorderRule } from "@/lib/api";
import { useApiResource } from "@/lib/use-api-resource";
import { defaultReorderLevels, maxStockLevel } from "./inventory-reorder-data";

const field = "mt-1 h-11 w-full min-w-0 rounded-md border border-control-border bg-surface px-3 font-normal text-foreground shadow-ui-field";

async function loadCatalog(token: string) {
  const [branches, products, stores] = await Promise.all([api.branches(token), api.products(token), api.stores(token)]);
  return { branches, products, stores };
}

export function ReorderRuleEditor({ rules, rulesReady, onSaved }: { rules: InventoryReorderRule[]; rulesReady: boolean; onSaved: () => void }) {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const { data, error, isLoading, reload } = useApiResource(loadCatalog);
  const [branchId, setBranchId] = useState("");
  const [productId, setProductId] = useState("");
  const [minimumEdit, setMinimumEdit] = useState<string | null>(null);
  const [targetEdit, setTargetEdit] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<ApiError | string>("");
  const branches = data?.branches.filter((branch) => !branch.archivedAt) ?? [];
  const branch = branches.find((item) => item.id === branchId);
  const products = data?.products.filter((product) => product.storeId === branch?.storeId && product.isActive && !product.archivedAt) ?? [];
  const initial = rules.find((rule) => rule.branchId === branchId && rule.productId === productId) ?? defaultReorderLevels;
  const minimum = minimumEdit ?? String(initial.minimum);
  const target = targetEdit ?? String(initial.target);
  const validLevels = minimum !== "" && target !== "" && Number.isInteger(Number(minimum)) && Number.isInteger(Number(target)) && Number(minimum) >= 0 && Number(target) > Number(minimum) && Number(target) <= maxStockLevel;

  function resetFeedback() {
    setSaved(false);
    setSaveError("");
  }

  function selectProduct(id: string) {
    setProductId(id);
    setMinimumEdit(null);
    setTargetEdit(null);
    resetFeedback();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || saving || !rulesReady || !validLevels || !branch || !products.some((product) => product.id === productId)) return;
    setSaving(true);
    resetFeedback();
    try {
      await api.saveInventoryReorderRule(auth.accessToken, { branchId, productId, minimum: Number(minimum), target: Number(target) });
      setSaved(true);
      onSaved();
    } catch (failure) {
      setSaveError(failure instanceof ApiError ? failure : t("requestFailed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Section title={t("reorderRules")}>
      <ResourceState isLoading={isLoading} error={error} isEmpty={!branches.length} emptyTitle={t("empty")} emptyDescription={t("emptyDescription")} forbiddenTitle={t("forbidden")} forbiddenDescription={t("forbiddenDescription")} errorTitle={t("requestFailed")} retryLabel={t("retry")} onRetry={reload}>
        <form aria-label={t("reorderRules")} onSubmit={save} className="space-y-4 text-sm">
          <p className="text-foreground-secondary">{t("reorderRuleHelp")}</p>
          <fieldset disabled={saving || !rulesReady} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className="min-w-0 font-semibold text-foreground-secondary">{t("branch")}
              <select required value={branchId} onChange={(event) => { setBranchId(event.target.value); selectProduct(""); }} className={field}>
                <option value="">{t("selectBranch")}</option>
                {branches.map((item) => <option key={item.id} value={item.id}>{(data?.stores.length ?? 0) > 1 ? `${data?.stores.find((store) => store.id === item.storeId)?.name ?? ""} · ` : ""}{item.name}</option>)}
              </select>
            </label>
            <label className="min-w-0 font-semibold text-foreground-secondary">{t("product")}
              <select required disabled={!branch} value={productId} onChange={(event) => selectProduct(event.target.value)} className={field}>
                <option value="">{t("selectProduct")}</option>
                {products.map((product) => <option key={product.id} value={product.id}>{product.name} · {product.sku}</option>)}
              </select>
            </label>
            <label className="min-w-0 font-semibold text-foreground-secondary">{t("minimumStock")}
              <input type="number" required min="0" max={maxStockLevel - 1} step="1" disabled={!productId} value={minimum} onChange={(event) => { setMinimumEdit(event.target.value); resetFeedback(); }} className={field} />
            </label>
            <label className="min-w-0 font-semibold text-foreground-secondary">{t("targetStock")}
              <input type="number" required min="1" max={maxStockLevel} step="1" disabled={!productId} value={target} onChange={(event) => { setTargetEdit(event.target.value); resetFeedback(); }} className={field} />
            </label>
          </fieldset>
          {!validLevels && minimum !== "" && target !== "" ? <p role="alert" className="text-danger">{t("reorderLevelsInvalid")}</p> : null}
          <RequestErrorNotice error={saveError} />
          {saved ? <p role="status" className="text-success">{t("reorderRuleSaved")}</p> : null}
          <PageAction type="submit" disabled={saving || !rulesReady || !productId || !validLevels}>{t(saving ? "loading" : "saveReorderRule")}</PageAction>
        </form>
      </ResourceState>
    </Section>
  );
}
