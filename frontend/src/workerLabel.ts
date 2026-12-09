/** UI noun for workforce people. API identifiers stay `worker_*`. */

export type WorkerDisplayLabel = "employee" | "consultant";

export type WorkerLabelOptions = {
  /** Override tenant default for a single surface. */
  label?: WorkerDisplayLabel | null;
  plural?: boolean;
  capitalize?: boolean;
};

const DEFAULT_LABEL: WorkerDisplayLabel = "employee";

export function normalizeWorkerDisplayLabel(
  value: string | null | undefined,
): WorkerDisplayLabel {
  return value === "consultant" ? "consultant" : DEFAULT_LABEL;
}

/**
 * Resolve display copy for the workforce person noun.
 * Prefer an explicit context `label` prop; otherwise use the tenant setting.
 */
export function workerLabel(
  tenantOrOverride?: WorkerDisplayLabel | string | null,
  options: WorkerLabelOptions = {},
): string {
  const resolved = normalizeWorkerDisplayLabel(
    options.label ?? tenantOrOverride ?? DEFAULT_LABEL,
  );
  const base = options.plural ? `${resolved}s` : resolved;
  if (!options.capitalize) return base;
  return base.charAt(0).toUpperCase() + base.slice(1);
}
