"use client";

import { type KeyboardEvent, type Ref, useCallback, useEffect, useId, useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { useApiResource } from "@/lib/use-api-resource";

const PAGE_SIZE = 20;
const MAX_SHOWN = 100;

type Item = { id: string; name: string };
type Page<T> = { items: T[]; hasMore: boolean };

/** A field that searches on the server, so it never needs the whole list. */
export function SearchPicker<T extends Item>({ label, selected, placeholder, noneLabel, required, inputRef, disabledIds, describe, load, onPick, className }: {
  label: string;
  selected: Item | null;
  placeholder: string;
  /** Adds a first choice that picks nothing. */
  noneLabel?: string;
  required?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  disabledIds?: ReadonlySet<string>;
  describe?: (item: T) => string;
  /** Must keep its identity between renders. */
  load: (accessToken: string, query: { search: string; limit: number }) => Promise<Page<T>>;
  onPick: (item: T | null) => void;
  className: string;
}) {
  const { t } = usePreferences();
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [active, setActive] = useState(-1);
  const [shown, setShown] = useState<Page<T> | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 200);
    return () => clearTimeout(timer);
  }, [text]);

  const loadPage = useCallback(
    async (accessToken: string) => (isOpen ? load(accessToken, { search, limit }) : null),
    [isOpen, limit, load, search],
  );
  const { data, error, isLoading } = useApiResource(loadPage);
  // The last results stay while the next ones load.
  if (data && data !== shown) setShown(data);

  const isCurrent = !isLoading && search === text.trim();
  const items = shown?.items ?? [];
  const choices: { key: string; label: string; detail?: string; disabled?: boolean; pick: () => void }[] = [
    ...(noneLabel && !text.trim() ? [{ key: "none", label: noneLabel, pick: () => choose(null) }] : []),
    ...items.map((item) => ({
      key: item.id,
      label: item.name,
      detail: describe?.(item),
      disabled: item.id !== selected?.id && disabledIds?.has(item.id),
      pick: () => choose(item),
    })),
    ...(shown?.hasMore && limit < MAX_SHOWN
      ? [{ key: "more", label: t("showMore"), pick: () => setLimit((current) => Math.min(MAX_SHOWN, current + PAGE_SIZE)) }]
      : []),
  ];

  /** Opens the list, or searches again when it is open. */
  function open(nextText: string) {
    setIsOpen(true);
    setText(nextText);
    setLimit(PAGE_SIZE);
    setActive(-1);
  }

  function close() {
    setIsOpen(false);
    setText("");
    setShown(null);
  }

  function choose(item: T | null) {
    onPick(item);
    close();
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) {
        open("");
        return;
      }
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = Math.min(choices.length - 1, Math.max(0, active + step));
      setActive(next);
      document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && isOpen && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      // Results for an earlier text must not be picked by accident.
      if (!isCurrent) return;
      const choice = active >= 0 ? choices[active] : text.trim() ? choices.find((item) => !item.disabled) : undefined;
      if (choice && !choice.disabled) choice.pick();
    } else if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  return (
    <div className="relative">
      <label htmlFor={`${id}-input`} className="block text-sm font-semibold text-foreground-secondary">{label}</label>
      <input
        ref={inputRef}
        id={`${id}-input`}
        type="text"
        role="combobox"
        aria-expanded={isOpen}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={isOpen && active >= 0 ? `${id}-${active}` : undefined}
        autoComplete="off"
        required={required && !selected}
        value={isOpen ? text : selected?.name ?? ""}
        placeholder={(isOpen && selected?.name) || placeholder}
        onFocus={(event) => event.target.select()}
        onClick={() => { if (!isOpen) open(""); }}
        onChange={(event) => open(event.target.value)}
        onKeyDown={handleKey}
        onBlur={close}
        className={`${className} placeholder:text-foreground-muted`}
      />
      <div hidden={!isOpen} className="absolute inset-x-0 z-20 mt-1 max-h-72 overflow-y-auto rounded-md border border-ui-border bg-surface shadow-ui-feature">
        <ul id={`${id}-list`} role="listbox" aria-label={label}>
          {choices.map((choice, index) => (
            <li
              key={choice.key}
              id={`${id}-${index}`}
              role="option"
              aria-selected={choice.key === (selected?.id ?? "none")}
              aria-disabled={choice.disabled || undefined}
              onMouseDown={(event) => event.preventDefault()}
              onClick={choice.disabled ? undefined : choice.pick}
              className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm ${index === active ? "bg-selected text-selected-foreground" : "hover:bg-surface-muted"} ${choice.disabled ? "cursor-not-allowed opacity-50" : ""} ${choice.key === "more" ? "font-semibold text-primary" : ""}`}
            >
              <span className="min-w-0 wrap-anywhere">{choice.label}</span>
              {choice.detail ? <span className="shrink-0 text-xs text-foreground-secondary">{choice.detail}</span> : null}
            </li>
          ))}
        </ul>
        <p role="status" className="px-3 py-2 text-xs text-foreground-secondary empty:hidden">
          {!isOpen ? "" : error ? error.message : isLoading && !shown ? t("loading") : isCurrent && !items.length ? t("noMatches") : shown?.hasMore && limit >= MAX_SHOWN ? t("typeToNarrow") : ""}
        </p>
      </div>
    </div>
  );
}
