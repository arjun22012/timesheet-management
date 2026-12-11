/** UI noun for workforce people. API identifiers stay `worker_*`. */

export type WorkerDisplayLabel = "consultant";

export type WorkerLabelOptions = {
  plural?: boolean;
  capitalize?: boolean;
};

const FIXED_LABEL: WorkerDisplayLabel = "consultant";

/** Always consultant — tenant setting and override props are ignored. */
export function normalizeWorkerDisplayLabel(
  _value?: string | null,
): WorkerDisplayLabel {
  return FIXED_LABEL;
}

/**
 * Resolve display copy for the workforce person noun.
 * Permanently "consultant" (plural/capitalize options still apply).
 */
export function workerLabel(
  _tenantOrOverride?: WorkerDisplayLabel | string | null,
  options: WorkerLabelOptions = {},
): string {
  const resolved = FIXED_LABEL;
  const base = options.plural ? `${resolved}s` : resolved;
  if (!options.capitalize) return base;
  return base.charAt(0).toUpperCase() + base.slice(1);
}
