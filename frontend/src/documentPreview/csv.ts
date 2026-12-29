import Papa from "papaparse";

import { MAX_ROWS, toTable, type SheetTable } from "./table";

export function readCsv(text: string): SheetTable[] {
  const { data } = Papa.parse<string[]>(text, { preview: MAX_ROWS + 1, skipEmptyLines: true });
  return [toTable("Table", data, String)];
}
