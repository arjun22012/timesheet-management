/** US-oriented display helpers (MM/DD/YYYY, en-US currency). */

export const APP_LOCALE = "en-US";

export function formatDate(value: string | Date, options?: Intl.DateTimeFormatOptions): string {
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString(APP_LOCALE, options ?? { month: "2-digit", day: "2-digit", year: "numeric" });
}

export function formatDateTime(value: string | Date): string {
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(APP_LOCALE, {
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** The server saves UTC; without a zone the browser would read it as local time. */
export function savedMoment(value: string | Date): Date {
  const hasZone = typeof value !== "string" || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
  return new Date(hasZone ? value : `${value}Z`);
}

/** A saved moment in New York time, such as 12/30/2026, 9:05 AM ET. */
export function formatTimestampUsa(value: string | Date): string {
  const date = savedMoment(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const text = date.toLocaleString(APP_LOCALE, {
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  });
  return `${text} ET`;
}

/**
 * The New York calendar date of a saved moment, such as an upload, as MM/DD/YYYY.
 * For calendar dates (expiry, period, entry) use formatIsoDateUsa, which never shifts the day.
 */
export function formatTimestampDateUsa(value: string | Date): string {
  const date = savedMoment(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return formatDate(date, {
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
    timeZone: "America/New_York",
  });
}

export function formatMoney(minor: number, currency = "USD"): string {
  return new Intl.NumberFormat(APP_LOCALE, { style: "currency", currency }).format(minor / 100);
}

export function formatIsoDateLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString(APP_LOCALE, {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** Date-only ISO (YYYY-MM-DD) as MM/DD/YYYY without timezone shift. */
export function formatIsoDateUsa(iso: string): string {
  const [year, month, day] = String(iso).slice(0, 10).split("-");
  if (!year || !month || !day) return iso;
  return `${month}/${day}/${year}`;
}

export function formatIsoPeriodUsa(start: string, end: string, separator = " – "): string {
  return `${formatIsoDateUsa(start)}${separator}${formatIsoDateUsa(end)}`;
}
