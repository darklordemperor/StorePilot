"use client";

import { ApiError } from "@/lib/api";
import { usePreferences } from "./app-preferences-provider";
import { EmptyState, ErrorState, LoadingRows } from "./dashboard-ui";
import { RequestErrorNotice } from "./request-error-notice";

export function ResourceState({
  isLoading,
  error,
  isEmpty,
  emptyTitle,
  emptyDescription,
  forbiddenTitle,
  forbiddenDescription,
  errorTitle,
  retryLabel,
  onRetry,
  children,
}: {
  isLoading: boolean;
  error: Error | null;
  isEmpty: boolean;
  emptyTitle: string;
  emptyDescription: string;
  forbiddenTitle: string;
  forbiddenDescription: string;
  errorTitle: string;
  retryLabel: string;
  onRetry: () => void;
  children: React.ReactNode;
}) {
  const { t } = usePreferences();
  if (isLoading) {
    return <div role="status"><span className="sr-only">{t("loading")}</span><div aria-hidden="true"><LoadingRows /></div></div>;
  }

  if (error) {
    const forbidden = error instanceof ApiError && error.status === 403;
    return (
      <ErrorState
        title={forbidden ? forbiddenTitle : errorTitle}
        description={<RequestErrorNotice error={error} message={forbidden ? forbiddenDescription : undefined} className="text-foreground-secondary" />}
        actionLabel={retryLabel}
        onRetry={onRetry}
      />
    );
  }

  if (isEmpty) {
    return <div role="status"><EmptyState title={emptyTitle} description={emptyDescription} /></div>;
  }

  return children;
}
