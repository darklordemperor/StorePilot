"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { API_BASE_URL } from "@/lib/api";
import { invalidationPathsForLiveEvent, type LiveEventType } from "@/lib/live-events";
import { clearResourceCache } from "@/lib/use-api-resource";

type LiveEventsContextValue = {
  connected: boolean;
  eventVersion: number;
  lastEventType: LiveEventType | null;
};

const LiveEventsContext = createContext<LiveEventsContextValue>({
  connected: false,
  eventVersion: 0,
  lastEventType: null,
});

const KNOWN_EVENTS: LiveEventType[] = [
  "SALE_COMPLETED",
  "CASH_SHIFT_CLOSED",
  "LOW_STOCK",
  "TRANSFER_APPROVED",
];

export function LiveEventsProvider({ children }: { children: React.ReactNode }) {
  const { auth } = useAuth();
  const { activeStoreId } = useStoreContext();
  const [connected, setConnected] = useState(false);
  const [eventVersion, setEventVersion] = useState(0);
  const [lastEventType, setLastEventType] = useState<LiveEventType | null>(null);

  useEffect(() => {
    const token = auth?.accessToken;
    if (!token) return;
    const controller = new AbortController();
    const qs = activeStoreId ? `?storeId=${encodeURIComponent(activeStoreId)}` : "";

    async function listen() {
      try {
        const response = await fetch(`${API_BASE_URL}/events/stream${qs}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
          signal: controller.signal,
        });
        if (!response.ok || !response.body) return;
        setConnected(true);
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        while (!controller.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          const matched = KNOWN_EVENTS.filter((eventType) => chunk.includes(eventType));
          if (matched.length > 0) {
            const paths = new Set<string>();
            for (const eventType of matched) {
              for (const path of invalidationPathsForLiveEvent(eventType)) {
                paths.add(path);
              }
            }
            if (paths.size > 0) {
              clearResourceCache(...paths);
            }
            setLastEventType(matched[matched.length - 1]);
            setEventVersion((current) => current + 1);
          }
        }
      } catch {
        setConnected(false);
      }
    }

    void listen();
    return () => {
      setConnected(false);
      controller.abort();
    };
  }, [auth?.accessToken, activeStoreId]);

  const value = useMemo(
    () => ({ connected, eventVersion, lastEventType }),
    [connected, eventVersion, lastEventType],
  );

  return <LiveEventsContext.Provider value={value}>{children}</LiveEventsContext.Provider>;
}

export function useLiveEvents() {
  return useContext(LiveEventsContext);
}
