"use client";

import { useEffect, useState } from "react";

/** The value once it has not changed for a moment, for searching while typing. */
export function useDebounced(value: string, delayMs = 250) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs, value]);
  return settled;
}
