import { useEffect, useId, useMemo, useRef, useState } from "react";

import type { SelectOption } from "./localeOptions";

export function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      {children}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}

function matchesQuery(option: SelectOption, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return (
    option.label.toLowerCase().includes(needle) ||
    option.value.toLowerCase().includes(needle)
  );
}

type SearchableSelectProps = {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  name?: string;
  label: string;
  placeholder?: string;
  disabled?: boolean;
};

export function SearchableSelect({
  options,
  value,
  onChange,
  onBlur,
  name,
  label,
  placeholder = "Search and select…",
  disabled,
}: SearchableSelectProps) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = options.find((option) => option.value === value);
  const filtered = useMemo(
    () => options.filter((option) => matchesQuery(option, query)),
    [options, query],
  );
  const display = selected ? selected.label : placeholder;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setQuery("");
        onBlur?.();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open, onBlur]);

  return (
    <div className="searchable-select" ref={rootRef}>
      <button
        type="button"
        className="searchable-select-trigger"
        aria-label={`${label}: ${display}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        disabled={disabled}
        onClick={() => {
          setOpen((prior) => !prior);
          setQuery("");
        }}
        onBlur={() => {
          if (!open) onBlur?.();
        }}
      >
        {display}
      </button>
      {name && <input type="hidden" name={name} value={value} readOnly />}
      {open && (
        <div className="searchable-select-panel">
          <input
            className="searchable-select-filter"
            type="search"
            value={query}
            autoFocus
            placeholder="Type to filter…"
            aria-label={`Filter ${label}`}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setOpen(false);
                setQuery("");
                onBlur?.();
              }
              if (event.key === "Enter" && filtered[0]) {
                event.preventDefault();
                onChange(filtered[0].value);
                setOpen(false);
                setQuery("");
                onBlur?.();
              }
            }}
          />
          <ul id={listId} className="searchable-select-list" role="listbox">
            {filtered.length === 0 && (
              <li className="searchable-select-empty">No matches</li>
            )}
            {filtered.map((option) => (
              <li key={option.value} role="option" aria-selected={option.value === value}>
                <button
                  type="button"
                  className={option.value === value ? "is-selected" : undefined}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                    setQuery("");
                    onBlur?.();
                  }}
                >
                  {option.label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

type MultiSearchableSelectProps = {
  options: SelectOption[];
  value: string[];
  onChange: (value: string[]) => void;
  onBlur?: () => void;
  name?: string;
  label: string;
  placeholder?: string;
  disabled?: boolean;
};

export function MultiSearchableSelect({
  options,
  value,
  onChange,
  onBlur,
  name,
  label,
  placeholder = "Search countries…",
  disabled,
}: MultiSearchableSelectProps) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = useMemo(() => {
    const selectedSet = new Set(value);
    return options.filter((option) => selectedSet.has(option.value));
  }, [options, value]);
  const filtered = useMemo(
    () => options.filter((option) => matchesQuery(option, query)),
    [options, query],
  );
  const display = selected.length
    ? selected.map((option) => option.label).join(", ")
    : placeholder;

  const close = () => {
    setOpen(false);
    setQuery("");
    onBlur?.();
  };

  const toggle = (code: string) => {
    if (value.includes(code)) {
      onChange(value.filter((entry) => entry !== code));
    } else {
      onChange([...value, code]);
    }
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        close();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open, onBlur]);

  return (
    <div className="multi-searchable-select" ref={rootRef}>
      {name &&
        value.map((code) => (
          <input key={code} type="hidden" name={name} value={code} readOnly />
        ))}
      <button
        type="button"
        className="searchable-select-trigger"
        aria-label={`${label}: ${display}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        disabled={disabled}
        onClick={() => {
          setOpen((prior) => !prior);
          setQuery("");
        }}
        onBlur={() => {
          if (!open) onBlur?.();
        }}
      >
        {display}
      </button>
      {open && (
        <div className="searchable-select-panel">
          <input
            className="searchable-select-filter"
            type="search"
            value={query}
            autoFocus
            placeholder={placeholder}
            aria-controls={listId}
            aria-label={`Filter ${label}`}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                close();
              }
            }}
          />
          <ul id={listId} className="multi-select-list" role="listbox" aria-multiselectable="true">
            {filtered.length === 0 && (
              <li className="searchable-select-empty">No matches</li>
            )}
            {filtered.map((option) => {
              const checked = value.includes(option.value);
              return (
                <li key={option.value} role="option" aria-selected={checked}>
                  <label className="multi-select-option">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => toggle(option.value)}
                    />
                    <span>{option.label}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
