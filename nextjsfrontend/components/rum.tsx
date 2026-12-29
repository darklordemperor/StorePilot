"use client";

import { useEffect, useState } from "react";
import { useReportWebVitals } from "next/web-vitals";
import { API_BASE_URL } from "../lib/api";

function permitted() {
  try {
    return (
      navigator.doNotTrack !== "1" &&
      !(navigator as Navigator & { globalPrivacyControl?: boolean })
        .globalPrivacyControl &&
      localStorage.getItem("storepilot.rum.off") !== "1"
    );
  } catch {
    return false;
  }
}

function template() {
  const path = location.pathname;
  if (path === "/login" || path === "/" || path === "/dashboard") return path;
  for (const section of [
    "products",
    "inventory",
    "sales-orders",
    "customers",
  ]) {
    const prefix = "/dashboard/" + section;
    if (path === prefix) return prefix;
    if (path.startsWith(prefix + "/")) return prefix + "/:id";
  }
  return "other";
}

let remaining = 32;
function report(name: string, value: number) {
  if (!permitted() || remaining <= 0 || !Number.isFinite(value) || value < 0)
    return;
  const body = JSON.stringify({
    name,
    value: Math.min(120000, Math.round(value * 1000) / 1000),
    route: template(),
    device: matchMedia("(max-width: 767px)").matches ? "mobile" : "desktop",
  });
  if (body.length > 256) return;
  remaining--;
  void fetch(API_BASE_URL + "/metrics/rum", {
    method: "POST",
    body,
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    referrerPolicy: "no-referrer",
    keepalive: true,
    redirect: "error",
  }).catch(() => {});
}

function vital({ name, value }: { name: string; value: number }) {
  if (["LCP", "INP", "CLS"].includes(name)) report(name, value);
}
function Sample() {
  useReportWebVitals(vital);
  useEffect(() => {
    const error = () => report("exception", 1);
    const read = (event: Event) =>
      report("fetch", (event as CustomEvent<number>).detail);
    const navigation = performance.getEntriesByType("navigation")[0];
    if (navigation)
      report("navigation", navigation.duration || performance.now());
    window.addEventListener("error", error);
    window.addEventListener("unhandledrejection", error);
    window.addEventListener("storepilot:fetch", read);
    return () => {
      window.removeEventListener("error", error);
      window.removeEventListener("unhandledrejection", error);
      window.removeEventListener("storepilot:fetch", read);
    };
  }, []);
  return null;
}
export function Rum({ rate }: { rate: number }) {
  const [enabled] = useState(
    () => typeof window !== "undefined" && permitted() && Math.random() < rate,
  );
  return enabled ? <Sample /> : null;
}
