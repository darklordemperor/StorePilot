import { usePreferences } from "./app-preferences-provider";
import { DashboardShell } from "./dashboard-shell";
import { FormSkeleton, LoadingState, TableSkeleton } from "./skeleton";
import type { TranslationKey } from "@/lib/i18n";

export function StoreWorkspaceLoading({ title, description }: {
  title: TranslationKey;
  description: TranslationKey;
}) {
  const { t } = usePreferences();
  return (
    <DashboardShell title={t(title)} description={t(description)}>
      <LoadingState>
        <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
          <div className="min-w-0 overflow-hidden"><TableSkeleton stackOnMobile /></div>
          <FormSkeleton />
        </div>
      </LoadingState>
    </DashboardShell>
  );
}
