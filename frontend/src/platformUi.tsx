import { useState, type ReactNode } from "react";

import { NAV_ICONS } from "./navIcons";
import { Icon } from "./StaffChrome";
import { WORKFORCE_TYPE_OPTIONS } from "./workforceTypes";

export function PageHeader({
  icon,
  title,
  description,
  children,
}: {
  /** Menu address whose icon marks this page. */
  icon: string;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <header className="platform-header">
      <span className="platform-header-icon">
        <Icon d={NAV_ICONS[icon].path} />
      </span>
      <div className="platform-header-text">
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {children && <div className="platform-header-actions">{children}</div>}
    </header>
  );
}

export function Panel({
  title,
  note,
  children,
  id,
}: {
  title: string;
  note?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section className="gft-surface platform-panel" id={id} aria-label={title}>
      <div className="platform-panel-head">
        <h2>{title}</h2>
        {note && <span className="platform-panel-note">{note}</span>}
      </div>
      {children}
    </section>
  );
}

export function Loading({ children }: { children: string }) {
  return (
    <p className="platform-state" role="status">
      {children}
    </p>
  );
}

export function LoadError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div className="platform-state">
      <p className="error" role="alert">
        {error.message}
      </p>
      <button type="button" className="ghost-ink" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="platform-state">{children}</div>;
}

export type Option = { readonly value: string; readonly label: string };

export function FilterSelect({
  label,
  all,
  value,
  options,
  onChange,
}: {
  label: string;
  all: string;
  value: string;
  options: readonly Option[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{all}</option>
        {value && !options.some((option) => option.value === value) && (
          <option value={value}>No longer listed</option>
        )}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Type choice for every list of sign-ins. People without a Type show under All types only. */
export function TypeFilter({
  value,
  onChange,
  options = WORKFORCE_TYPE_OPTIONS,
}: {
  value: string;
  onChange: (value: string) => void;
  options?: readonly { value: string; label: string }[];
}) {
  return (
    <FilterSelect
      label="Type"
      all="All types"
      value={value}
      options={options}
      onChange={onChange}
    />
  );
}

export function SearchField({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="field platform-search">
      <span>{label}</span>
      <input
        type="search"
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

export function FilterBar({
  children,
  count,
  onClear,
}: {
  children: ReactNode;
  count?: string;
  /** Pass only while a filter is on. */
  onClear?: () => void;
}) {
  return (
    <div className="platform-filters" role="group" aria-label="Filters">
      {children}
      <div className="platform-filters-result">
        {count && <span role="status">{count}</span>}
        {onClear && (
          <button type="button" className="ghost-ink" onClick={onClear}>
            Clear filters
          </button>
        )}
      </div>
    </div>
  );
}

const STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Active",
  INVITED: "Invited",
  DISABLED: "Blocked",
  SUBMITTED: "Waiting",
  APPROVED: "Not activated",
  REJECTED: "Rejected",
  SUSPENDED: "Suspended",
};

const STATUS_TONES: Record<string, string> = { APPROVED: "submitted", SUSPENDED: "disabled" };

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`badge ${STATUS_TONES[status] ?? status.toLowerCase()}`}>
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

export function ShareLink({ url }: { url: string }) {
  const [copied, setCopied] = useState<string | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied("Enrollment link copied.");
    } catch {
      setCopied("Select the enrollment link and copy it manually.");
    }
  }
  return (
    <div className="platform-share">
      <label className="field">
        <span>Enrollment link</span>
        <input value={url} readOnly onFocus={(event) => event.target.select()} />
      </label>
      <button type="button" className="ghost-ink" onClick={() => void copy()}>
        Copy link
      </button>
      {copied && <span role="status">{copied}</span>}
    </div>
  );
}

export type NoticeValue = { tone: "success" | "error"; text: string; link?: string | null };

export function Notice({ notice }: { notice: NoticeValue | null }) {
  if (!notice) return null;
  return (
    <div className={`platform-notice is-${notice.tone}`}>
      <p role={notice.tone === "error" ? "alert" : "status"}>{notice.text}</p>
      {notice.link && <ShareLink key={notice.link} url={notice.link} />}
    </div>
  );
}

export function FormErrors({ errors }: { errors: string[] }) {
  if (errors.length === 0) return null;
  return (
    <ul className="error form-span field-errors" role="alert">
      {errors.map((message) => (
        <li key={message}>{message}</li>
      ))}
    </ul>
  );
}
