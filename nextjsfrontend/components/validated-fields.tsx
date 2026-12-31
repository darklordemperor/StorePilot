"use client";

import type { ComponentProps } from "react";
import { usePreferences } from "./app-preferences-provider";

type InputProps = Pick<ComponentProps<"input">, "value" | "onChange" | "className" | "placeholder">;

export function ValidatedInput({ kind, min, ...props }: InputProps & {
  kind: "money" | "quantity" | "date";
  min?: string | number;
}) {
  const { t } = usePreferences();
  const message = t(kind === "date" ? "reportInvalidDates" : kind === "money" ? "invalidMoney" : "invalidQuantity");
  return (
    <input
      {...props}
      type={kind === "date" ? "date" : "number"}
      required
      min={min}
      max={kind === "quantity" ? 2147483647 : kind === "money" ? 999999999999.99 : undefined}
      step={kind === "money" ? "0.01" : 1}
      onInvalid={(event) => event.currentTarget.setCustomValidity(message)}
      onInput={(event) => event.currentTarget.setCustomValidity("")}
    />
  );
}

export function MoneyField({ label, ...props }: InputProps & { label: string; min: string }) {
  return (
    <label className="block text-sm font-semibold text-foreground-secondary">
      {label}
      <ValidatedInput kind="money" {...props}
        className="mt-2 h-11 w-full rounded-lg border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field focus:border-primary focus:ring-4 focus:ring-primary/20"
      />
    </label>
  );
}
