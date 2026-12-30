import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";

export type FeatureTile = {
  id: string;
  title: string;
  /** Short enterprise label only; omit marketing blurbs. */
  description?: string;
  meta?: string;
  /** When true, tile cannot open the feature (e.g. Accounts bootstrap incomplete). */
  disabled?: boolean;
};

type FeatureHubProps = {
  tiles: FeatureTile[];
  activeId: string | null;
  onSelect: (id: string) => void;
};

const TILT_MAX_DEG = 6.5;
const HUB_ENTER_STAGGER_MS = 45;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function clearTileTilt(el: HTMLElement) {
  el.style.removeProperty("--tilt-x");
  el.style.removeProperty("--tilt-y");
}

function setTileTilt(el: HTMLElement, event: ReactPointerEvent<HTMLButtonElement>) {
  if (prefersReducedMotion()) {
    clearTileTilt(el);
    return;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return;
  const px = (event.clientX - rect.left) / rect.width - 0.5;
  const py = (event.clientY - rect.top) / rect.height - 0.5;
  // Slightly nonlinear response near edges for a more tactile feel.
  const soften = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), 0.92);
  const rx = -soften(py) * TILT_MAX_DEG;
  const ry = soften(px) * TILT_MAX_DEG;
  el.style.setProperty("--tilt-x", `${rx.toFixed(2)}deg`);
  el.style.setProperty("--tilt-y", `${ry.toFixed(2)}deg`);
}

/** PERF: pure presentational hub — parent should pass a stable/memoized `tiles` array. */
export function FeatureHub({ tiles, activeId, onSelect }: FeatureHubProps) {
  const reduceMotion = prefersReducedMotion();
  return (
    <div className="feature-hub" role="list">
      {tiles.map((tile, index) => {
        const active = activeId === tile.id;
        const disabled = Boolean(tile.disabled);
        const enterDelay = reduceMotion ? 0 : index * HUB_ENTER_STAGGER_MS;
        return (
          <button
            key={tile.id}
            type="button"
            role="listitem"
            className={`feature-hub-tile gft-surface gft-surface--tilt${active ? " is-active" : ""}${disabled ? " is-disabled" : ""}`}
            style={
              enterDelay
                ? ({ ["--hub-enter-delay" as string]: `${enterDelay}ms` } as CSSProperties)
                : undefined
            }
            aria-label={tile.title}
            aria-pressed={active}
            aria-disabled={disabled || undefined}
            disabled={disabled}
            onClick={() => {
              if (disabled) return;
              onSelect(tile.id);
            }}
            onPointerMove={(event) => {
              if (disabled) return;
              setTileTilt(event.currentTarget, event);
            }}
            onPointerLeave={(event) => clearTileTilt(event.currentTarget)}
            onPointerCancel={(event) => clearTileTilt(event.currentTarget)}
          >
            <span className="feature-hub-tile-title">{tile.title}</span>
            {tile.meta && tile.meta.trim() ? (
              <span className="feature-hub-tile-meta">{tile.meta}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Topmost open dialog owns Escape/Tab; nested confirmations stack above hubs. */
const featureDialogStack: symbol[] = [];

type FeatureDialogProps = {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  extraWide?: boolean;
  panelClassName?: string;
};

export function FeatureDialog({
  open,
  title,
  description,
  onClose,
  children,
  wide = false,
  extraWide = false,
  panelClassName = "",
}: FeatureDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const stackId = Symbol("feature-dialog");
    featureDialogStack.push(stackId);
    const previousOverflow = document.body.style.overflow;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = "hidden";

    const isTop = () => featureDialogStack[featureDialogStack.length - 1] === stackId;

    const focusPanel = () => {
      const panel = panelRef.current;
      if (!panel || !isTop()) return;
      // Keep the field someone already reached, so typing never lands in another one.
      if (panel.contains(document.activeElement)) return;
      // Prefer body controls so Close does not steal first focus.
      const body = panel.querySelector<HTMLElement>(".feature-dialog-body");
      const first =
        body?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ??
        panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (first ?? panel).focus();
    };
    const frame = window.requestAnimationFrame(focusPanel);

    // Mark underlay dialogs inert while this one is on top.
    const underlays = [...document.querySelectorAll<HTMLElement>(".feature-dialog-root")].filter(
      (node) => node !== rootRef.current,
    );
    underlays.forEach((node) => {
      node.setAttribute("inert", "");
      node.setAttribute("aria-hidden", "true");
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTop()) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const nodes = [
        ...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ].filter((node) => !node.hasAttribute("disabled") && node.tabIndex !== -1);
      if (nodes.length === 0) {
        event.preventDefault();
        panelRef.current.focus();
        return;
      }
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.cancelAnimationFrame(frame);
      const wasTop = isTop();
      const index = featureDialogStack.lastIndexOf(stackId);
      if (index >= 0) featureDialogStack.splice(index, 1);
      underlays.forEach((node) => {
        node.removeAttribute("inert");
        node.removeAttribute("aria-hidden");
      });
      if (featureDialogStack.length === 0) {
        document.body.style.overflow = previousOverflow;
      }
      window.removeEventListener("keydown", onKeyDown, true);
      if (wasTop) {
        previouslyFocused?.focus();
      }
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="feature-dialog-root" ref={rootRef}>
      <button
        type="button"
        className="feature-dialog-backdrop"
        aria-label="Close feature panel"
        onClick={() => onCloseRef.current()}
      />
      <div
        ref={panelRef}
        className={`feature-dialog-panel gft-surface card form-section${wide || extraWide ? " is-wide" : ""}${extraWide ? " is-xl" : ""}${panelClassName ? ` ${panelClassName}` : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
      >
        <div className="form-section-heading feature-dialog-head">
          <div className="feature-dialog-heading-copy">
            <h2 id={titleId} className="feature-dialog-title">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="feature-dialog-subtitle">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            className="ghost-ink feature-dialog-close"
            onClick={() => onCloseRef.current()}
          >
            Close
          </button>
        </div>
        <div className="feature-dialog-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

const FEATURE_CODE_LABELS: Record<string, string> = {
  MSA: "MSA — Master Service Agreement",
  PO: "PO — Purchase Order",
  OTHER_CONTRACT: "Other contract",
  CONFIDENTIAL: "Confidential",
  INTERNAL: "Internal",
  PUBLIC: "Public",
  ARCHIVE: "Archive",
  DELETE: "Delete",
  PENDING: "Pending",
  PENDING_SUBMISSION: "Pending submission",
  SUBMITTED: "Submitted",
  UNDER_REVIEW: "Under review",
  REVISION_REQUESTED: "Revision requested",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  LOCKED: "Locked",
  INVOICED: "Invoiced",
  COMPLETED: "Completed",
  FAILED: "Failed",
  ACTIVE: "Active",
  INACTIVE: "Inactive",
  INVITED: "Invited",
  DISABLED: "Disabled",
  DRAFT: "Draft",
  ISSUED: "Issued",
  PAID: "Paid",
  PARTIALLY_PAID: "Partially paid",
  POSTED: "Posted",
  REVERSED: "Reversed",
  VOID: "Void",
  PLANNED: "Planned",
  CLOUD: "Cloud",
  BUSINESS_HOURS: "Business hours",
  REMOTE: "Remote",
};

/** Turn enum-like codes into sentence-case labels for dialog meta. */
export function formatFeatureCode(value: string): string {
  if (FEATURE_CODE_LABELS[value]) return FEATURE_CODE_LABELS[value];
  return value
    .toLowerCase()
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export type FeatureRecordMeta = {
  label: string;
  value: string;
  tone?: "msa" | "po" | "other";
};

type FeatureRecordRowProps = {
  title: string;
  meta?: FeatureRecordMeta[];
  actions?: ReactNode;
  children?: ReactNode;
  onOpen?: () => void;
};

/** Shared readable list row for FeatureDialog bodies (name + labeled meta). */
export function FeatureRecordRow({
  title,
  meta,
  actions,
  children,
  onOpen,
}: FeatureRecordRowProps) {
  return (
    <li className={`feature-record-row${onOpen ? " is-selectable" : ""}`}>
      <div className="feature-record-main">
        <div className="feature-record-copy">
          {onOpen ? (
            <button type="button" className="feature-record-title-button" onClick={onOpen}>
              <span className="feature-record-title">{title}</span>
            </button>
          ) : (
            <p className="feature-record-title">{title}</p>
          )}
          {meta && meta.length > 0 ? (
            <dl className="feature-record-meta">
              {meta.map((item) => (
                <div className="feature-record-meta-item" key={`${item.label}-${item.value}`}>
                  <dt>{item.label}</dt>
                  <dd className={item.tone ? `doc-type-badge is-${item.tone}` : undefined}>
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
          {children}
        </div>
        {actions ? <div className="feature-record-actions">{actions}</div> : null}
      </div>
    </li>
  );
}

type FeatureRecordListProps = {
  children: ReactNode;
  label?: string;
  toolbar?: ReactNode;
};

export function FeatureRecordList({ children, label, toolbar }: FeatureRecordListProps) {
  return (
    <div className="feature-record-block">
      {toolbar ? <div className="feature-dialog-toolbar">{toolbar}</div> : null}
      {label ? <p className="feature-dialog-section-label">{label}</p> : null}
      <ul className="gft-surface feature-record-list is-stack">{children}</ul>
    </div>
  );
}

export type ManageableRecord = {
  id: string;
  title: string;
  meta?: FeatureRecordMeta[];
};

type FeatureManageableRecordsProps = {
  records?: ManageableRecord[];
  label?: string;
  emptyMessage?: string;
  addLabel?: string;
  onAdd?: () => void;
  onOpen?: (id: string) => void;
  onEdit?: (id: string) => void;
  onDelete?: (id: string) => void;
  busyId?: string | null;
  searchPlaceholder?: string;
  rowActions?: (id: string) => ReactNode;
  /** Extra list filters, shown next to the search field. */
  filters?: ReactNode;
};

function recordMatchesSearch(record: ManageableRecord, query: string): boolean {
  if (!query) return true;
  if (record.title.toLowerCase().includes(query)) return true;
  return (record.meta ?? []).some(
    (item) =>
      item.label.toLowerCase().includes(query) || item.value.toLowerCase().includes(query),
  );
}

/**
 * Shared Current-X list: Add + search toolbar, then stacked full-width rows.
 * Search is local so typing does not refetch. Pass onOpen for a detail pop-out.
 */
export function FeatureManageableRecords({
  records,
  label = "Existing records",
  emptyMessage = "No records yet.",
  addLabel,
  onAdd,
  onOpen,
  onEdit,
  onDelete,
  busyId = null,
  searchPlaceholder = "Search records",
  rowActions,
  filters,
}: FeatureManageableRecordsProps) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const visible = useMemo(
    () => (records ?? []).filter((record) => recordMatchesSearch(record, query)),
    [records, query],
  );
  const toolbar = (
    <div className="feature-dialog-toolbar feature-grid-toolbar">
      {onAdd && addLabel ? (
        <button type="button" className="ghost-ink" onClick={onAdd}>
          {addLabel}
        </button>
      ) : null}
      <label className="field feature-grid-search">
        <span className="sr-only">Search</span>
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
        />
      </label>
      {filters}
    </div>
  );
  const showActions = Boolean(onEdit || onDelete || rowActions);

  if (!records?.length) {
    return (
      <div className="feature-record-block">
        {toolbar}
        <p className="muted">{emptyMessage}</p>
      </div>
    );
  }

  if (!visible.length) {
    return (
      <div className="feature-record-block">
        {toolbar}
        {label ? <p className="feature-dialog-section-label">{label}</p> : null}
        <p className="muted">No matching records.</p>
      </div>
    );
  }

  return (
    <div className="feature-record-block">
      {toolbar}
      {label ? <p className="feature-dialog-section-label">{label}</p> : null}
      <ul className="gft-surface feature-record-list is-stack">
        {visible.map((record) => (
          <FeatureRecordRow
            key={record.id}
            title={record.title}
            meta={record.meta}
            onOpen={onOpen ? () => onOpen(record.id) : undefined}
            actions={
              showActions ? (
                <>
                  {rowActions ? rowActions(record.id) : null}
                  {onEdit ? (
                    <button
                      type="button"
                      className="ghost-ink"
                      disabled={busyId === record.id}
                      onClick={() => onEdit(record.id)}
                    >
                      Edit
                    </button>
                  ) : null}
                  {onDelete ? (
                    <button
                      type="button"
                      className="ghost-ink"
                      disabled={busyId === record.id}
                      onClick={() => onDelete(record.id)}
                    >
                      Delete
                    </button>
                  ) : null}
                </>
              ) : undefined
            }
          />
        ))}
      </ul>
    </div>
  );
}

type FeatureConfirmDialogProps = {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onClose: () => void;
};

/** Nested confirm dialog for destructive record actions. */
export function FeatureConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Delete",
  busy = false,
  error,
  onConfirm,
  onClose,
}: FeatureConfirmDialogProps) {
  return (
    <FeatureDialog open={open} title={title} description={description} onClose={onClose}>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="feature-dialog-toolbar">
        <button type="button" className="ghost-ink" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button type="button" onClick={onConfirm} disabled={busy}>
          {busy ? "Working…" : confirmLabel}
        </button>
      </div>
    </FeatureDialog>
  );
}

type FeatureDialogLinksProps = {
  links: { to: string; label: string }[];
};

/** Quiet related-page links inside dialogs (replaces middot link jams). */
export function FeatureDialogLinks({ links }: FeatureDialogLinksProps) {
  return (
    <nav className="feature-dialog-links" aria-label="Related pages">
      {links.map((link) => (
        <Link key={link.to} className="feature-dialog-link" to={link.to}>
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
