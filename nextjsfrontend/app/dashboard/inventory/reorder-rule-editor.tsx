"use client";

import { type FormEvent, useCallback, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { FormSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { PageAction, Section } from "@/components/dashboard-ui";
import { ProductPicker } from "@/components/product-picker";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ResourceState } from "@/components/resource-state";
import { api, ApiError } from "@/lib/api";
import { useApiResource } from "@/lib/use-api-resource";
import { defaultReorderLevels, maxStockLevel } from "./inventory-reorder-data";

const field = "mt-1 h-11 w-full min-w-0 rounded-md border border-control-border bg-surface px-3 font-normal text-foreground shadow-ui-field";

async function loadCatalog(token: string) {
  const [branches, stores] = await Promise.all([api.branches(token), api.stores(token)]);
  return { branches, stores };
}

export function ReorderRuleEditor({ onSaved }: { onSaved: () => void }) {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const { data, error, isLoading, reload } = useApiResource(loadCatalog);
  const [branchId, setBranchId] = useState("");
  const [product, setProduct] = useState<{ id: string; name: string } | null>(null);
  const productId = product?.id;
  const [minimumEdit, setMinimumEdit] = useState<string | null>(null);
  const [targetEdit, setTargetEdit] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<ApiError | string>("");
  const branches = data?.branches.filter((branch) => !branch.archivedAt) ?? [];
  const branch = branches.find((item) => item.id === branchId);
  const loadLevels = useCallback(
    async (token: string) => (branchId && productId ? api.stockLevels(token, { branchId, productId, limit: 1 }) : null),
    [branchId, productId],
  );
  const levels = useApiResource(loadLevels);
  const levelsReady = !levels.isLoading && !levels.error;
  const initial = levels.data?.items[0] ?? defaultReorderLevels;
  const minimum = minimumEdit ?? String(initial.minimum);
  const target = targetEdit ?? String(initial.target);
  const validLevels = minimum !== "" && target !== "" && Number.isInteger(Number(minimum)) && Number.isInteger(Number(target)) && Number(minimum) >= 0 && Number(target) > Number(minimum) && Number(target) <= maxStockLevel;

  function resetFeedback() {
    setSaved(false);
    setSaveError("");
  }

  function selectProduct(next: { id: string; name: string } | null) {
    setProduct(next);
    setMinimumEdit(null);
    setTargetEdit(null);
    resetFeedback();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || saving || !levelsReady || !validLevels || !branch || !productId) return;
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
      <ResourceState skeleton={<FormSkeleton fields={4} twoColumns />} isLoading={isLoading} error={error} isEmpty={!branches.length} emptyTitle={t("empty")} emptyDescription={t("emptyDescription")} forbiddenTitle={t("forbidden")} forbiddenDescription={t("forbiddenDescription")} errorTitle={t("requestFailed")} retryLabel={t("retry")} onRetry={reload}>
        <form aria-label={t("reorderRules")} onSubmit={save} className="space-y-4 text-sm">
          <p className="text-foreground-secondary">{t("reorderRuleHelp")}</p>
          <fieldset disabled={saving} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className="min-w-0 font-semibold text-foreground-secondary">{t("branch")}
              <select required value={branchId} onChange={(event) => { setBranchId(event.target.value); selectProduct(null); }} className={field}>
                <option value="">{t("selectBranch")}</option>
                {branches.map((item) => <option key={item.id} value={item.id}>{(data?.stores.length ?? 0) > 1 ? `${data?.stores.find((store) => store.id === item.storeId)?.name ?? ""} · ` : ""}{item.name}</option>)}
              </select>
            </label>
            <ProductPicker storeId={branch?.storeId} branchId={branchId || undefined} selected={product} onPick={selectProduct} className={field} />
            <label className="min-w-0 font-semibold text-foreground-secondary">{t("minimumStock")}
              <input type="number" required min="0" max={maxStockLevel - 1} step="1" disabled={!productId || !levelsReady} value={minimum} onChange={(event) => { setMinimumEdit(event.target.value); resetFeedback(); }} className={field} />
            </label>
            <label className="min-w-0 font-semibold text-foreground-secondary">{t("targetStock")}
              <input type="number" required min="1" max={maxStockLevel} step="1" disabled={!productId || !levelsReady} value={target} onChange={(event) => { setTargetEdit(event.target.value); resetFeedback(); }} className={field} />
            </label>
          </fieldset>
          {!validLevels && minimum !== "" && target !== "" ? <p role="alert" className="text-danger">{t("reorderLevelsInvalid")}</p> : null}
          <RequestErrorNotice error={saveError || levels.error} />
          {saved ? <p role="status" className="text-success">{t("reorderRuleSaved")}</p> : null}
          <PageAction type="submit" disabled={saving || !levelsReady || !productId || !validLevels}>{t(saving ? "loading" : "saveReorderRule")}</PageAction>
        </form>
      </ResourceState>
    </Section>
  );
}
