"use client";

import { useCallback, useEffect, useState } from "react";
import { useApiResource } from "@/lib/use-api-resource";

type Page<T> = { items: T[]; hasMore: boolean };

/** Loads one page of a list at a time. Pages count from 0. */
export function usePagedList<T>(
  /** Must keep its identity between renders. A new one starts at the first page. */
  load: (accessToken: string, query: { limit: number; offset: number }) => Promise<Page<T> | T[]>,
  { pageSize = 20, revision }: { pageSize?: number; revision?: string | number } = {},
) {
  const [position, setPosition] = useState({ load, page: 0 });
  const page = position.load === load ? position.page : 0;
  const loadPage = useCallback(
    async (accessToken: string): Promise<Page<T>> => {
      // Lists without hasMore are asked for one more, which tells the same.
      const result = await load(accessToken, { limit: pageSize, offset: page * pageSize });
      return Array.isArray(result) ? { items: result.slice(0, pageSize), hasMore: result.length > pageSize } : result;
    },
    [load, page, pageSize],
  );
  const { data, error, isLoading, reload } = useApiResource(loadPage, revision);
  const setPage = useCallback((next: number) => setPosition({ load, page: next }), [load]);
  // The last row of the last page may be gone after a change.
  const isPastEnd = !isLoading && page > 0 && data?.items.length === 0;
  useEffect(() => {
    if (isPastEnd) queueMicrotask(() => setPage(page - 1));
  }, [isPastEnd, page, setPage]);

  return {
    items: data?.items ?? [],
    hasMore: data?.hasMore ?? false,
    page,
    setPage,
    error,
    isLoading: isLoading || isPastEnd,
    reload,
  };
}
