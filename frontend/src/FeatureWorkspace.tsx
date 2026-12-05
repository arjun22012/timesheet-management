import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type FeatureTile = {
  id: string;
  title: string;
  description: string;
  meta?: string;
};

type FeatureHubProps = {
  tiles: FeatureTile[];
  activeId: string | null;
  onSelect: (id: string) => void;
};

export function FeatureHub({ tiles, activeId, onSelect }: FeatureHubProps) {
  return (
    <div className="feature-hub" role="list">
      {tiles.map((tile) => {
        const active = activeId === tile.id;
        return (
          <button
            key={tile.id}
            type="button"
            role="listitem"
            className={`feature-hub-tile${active ? " is-active" : ""}`}
            aria-pressed={active}
            onClick={() => onSelect(tile.id)}
          >
            <span className="feature-hub-tile-title">{tile.title}</span>
            <span className="feature-hub-tile-desc">{tile.description}</span>
            {tile.meta ? <span className="feature-hub-tile-meta">{tile.meta}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

type FeatureDialogProps = {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
};

export function FeatureDialog({
  open,
  title,
  description,
  onClose,
  children,
  wide = false,
}: FeatureDialogProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    panelRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="feature-dialog-root">
      <button
        type="button"
        className="feature-dialog-backdrop"
        aria-label="Close feature panel"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        className={`feature-dialog-panel card form-section${wide ? " is-wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="form-section-heading feature-dialog-head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {description ? <p className="muted">{description}</p> : null}
          </div>
          <button type="button" className="ghost-ink feature-dialog-close" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="feature-dialog-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
