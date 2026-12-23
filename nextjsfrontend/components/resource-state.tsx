"use client";

import { ApiError } from "@/lib/api";
import { EmptyState, ErrorState } from "./dashboard-ui";
import { RequestErrorNotice } from "./request-error-notice";
import { LoadingState, TableSkeleton } from "./skeleton";

/** Shows what was loaded, or why it cannot. A refresh keeps the old content until the new one is there. */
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
  skeleton = <TableSkeleton />,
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
  /** What stands in for the content during the first load. */
  skeleton?: React.ReactNode;
  children: React.ReactNode;
}) {
  if (isLoading && isEmpty) return <LoadingState>{skeleton}</LoadingState>;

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
