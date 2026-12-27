"use client";

import { useEffect, useState } from "react";
import { Field } from "./dashboard-ui";
import { usePreferences } from "./app-preferences-provider";

/** Keep keystrokes local so the table only re-renders for a settled query. */
export function ProductSearchField({
  onSearch,
}: {
  onSearch: (text: string) => void;
}) {
  const { t } = usePreferences();
  const [text, setText] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => onSearch(text.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [onSearch, text]);
  return (
    <Field
      type="search"
      label={t("searchProducts")}
      placeholder={t("searchProductsPlaceholder")}
      value={text}
      onChange={(event) => setText(event.target.value)}
    />
  );
}
