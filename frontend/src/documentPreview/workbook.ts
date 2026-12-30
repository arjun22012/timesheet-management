import readXlsxFile, { type Cell } from "read-excel-file/web-worker";

import { toTable, type SheetTable } from "./table";

/** Excel's built-in number formats that change how a value reads. */
const BUILT_IN_FORMATS: Record<number, string> = {
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  5: "$#,##0",
  6: "$#,##0",
  7: "$#,##0.00",
  8: "$#,##0.00",
  9: "0%",
  10: "0.00%",
  37: "#,##0",
  38: "#,##0",
  39: "#,##0.00",
  40: "#,##0.00",
  41: "#,##0",
  42: "$#,##0",
  43: "#,##0.00",
  44: "$#,##0.00",
};

/** Follows the common money, percent and decimal formats; anything else shows the plain number. */
export function formatNumber(value: number, code = ""): string {
  const section = code.split(";")[0];
  const outsideBrackets = section.replace(/\[[^\]]*\]/g, "");
  const symbol =
    /\[\$([^\]-]+)/.exec(section)?.[1] ?? /[$€£¥₹]/.exec(outsideBrackets)?.[0] ?? "";
  const digits = outsideBrackets
    .replace(/"[^"]*"|\\.|_.|\*./g, "")
    .replace(/[$€£¥₹()\s-]/g, "");
  const known = /^[#0,]+(?:\.(0+))?(%?)$/.exec(digits);
  if (!known) return String(Number(value.toPrecision(12)));
  const decimals = known[1]?.length ?? 0;
  const amount = Math.abs(known[2] ? value * 100 : value).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: digits.includes(","),
  });
  return `${value < 0 ? "-" : ""}${symbol}${amount}${known[2]}`;
}

/** Excel has no time zones; the reader reports what the sheet shows as UTC. */
export function formatSheetDate(value: Date): string {
  const date = value.toLocaleDateString("en-US", {
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });
  const time = value.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  });
  // A time on its own is stored on the day before Excel's calendar starts.
  if (value.getUTCFullYear() < 1900) return time;
  return value.getTime() % 86_400_000 === 0 ? date : `${date}, ${time}`;
}

function cellText(cell: Cell | null): string {
  const value = cell?.value;
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return formatSheetDate(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") {
    return formatNumber(value, cell?.format ?? BUILT_IN_FORMATS[cell?.formatId ?? 0]);
  }
  return String(value);
}

export async function readWorkbook(buffer: ArrayBuffer): Promise<SheetTable[]> {
  const sheets = await readXlsxFile(buffer, { detailed: true, trim: false });
  return sheets.map((sheet) => toTable(sheet.sheet, sheet.cells, cellText));
}
