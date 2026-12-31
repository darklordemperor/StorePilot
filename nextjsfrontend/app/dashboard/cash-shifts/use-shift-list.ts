import { useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";
import { useLiveEvents } from "@/components/live-events-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { api } from "@/lib/api";
import type { Branch, CashShift } from "@/lib/api";
import { useApiResource } from "@/lib/use-api-resource";

type CashShiftsPayload = {
  shifts: CashShift[];
  branches: Branch[];
};

const PAGE_SIZE = 20;

export function useShiftList() {
  const { activeStoreId } = useStoreContext();
  const { revisions } = useLiveEvents();
  // In the address, because the alert links to it.
  const needsReview = useSearchParams().get("review") === "1";
  const scopeKey = `${activeStoreId || "all"}${needsReview ? ":review" : ""}`;
  const [pageState, setPageState] = useState({ scope: scopeKey, value: 1 });
  const page = pageState.scope === scopeKey ? pageState.value : 1;
  const setPage = (next: number) => setPageState({ scope: scopeKey, value: Math.max(1, next) });

  const loadShifts = useCallback(
    async (token: string): Promise<CashShiftsPayload> => {
      const [shifts, branches] = await Promise.all([
        api.cashShifts(token, {
          storeId: activeStoreId || undefined,
          needsReview,
          offset: (page - 1) * PAGE_SIZE,
          limit: PAGE_SIZE + 1,
        }),
        api.branches(token),
      ]);
      return {
        shifts,
        branches: activeStoreId ? branches.filter((branch) => branch.storeId === activeStoreId) : branches,
      };
    },
    [activeStoreId, needsReview, page],
  );

  const { data, error, isLoading, reload } = useApiResource(
    loadShifts,
    `dashboard:cash-shifts:${scopeKey}:p${page}:${revisions.CASH_SHIFT_CLOSED}:${revisions.CASH_SHIFT_REVIEWED}:${revisions.SALE_COMPLETED}`,
  );
  const rawShifts = data?.shifts ?? [];
  const shifts = rawShifts.slice(0, PAGE_SIZE);
  const hasNext = !isLoading && rawShifts.length > PAGE_SIZE;
  const hasPrevious = !isLoading && page > 1;
  const activeBranches = (data?.branches ?? []).filter((branch) => !branch.archivedAt);

  return { needsReview, page, setPage, shifts, hasNext, hasPrevious, activeBranches, isLoading, error, reload };
}

export type ShiftList = ReturnType<typeof useShiftList>;
