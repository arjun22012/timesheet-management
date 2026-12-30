export const MAX_ROWS = 5000;
const MAX_COLUMNS = 100;

export interface SheetTable {
  name: string;
  rows: string[][];
  /** True when the file holds more than the preview keeps. */
  cut: boolean;
}

export function toTable<T>(name: string, rows: T[][], toText: (cell: T) => string): SheetTable {
  const kept = rows.slice(0, MAX_ROWS);
  const width = kept.reduce((widest, row) => Math.max(widest, row.length), 0);
  return {
    name,
    rows: kept.map((row) => row.slice(0, MAX_COLUMNS).map(toText)),
    cut: rows.length > MAX_ROWS || width > MAX_COLUMNS,
  };
}
