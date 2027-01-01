import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  downloadExcelTemplate,
  listMyExcelTimesheets,
  getExcelTimesheetContext,
  uploadExcelTimesheet,
  type ExcelTimesheet,
} from "./api";
import { useAuth } from "./auth";
import { ConsultantTimesheets } from "./ConsultantTimesheets";
import { usesExcelTimesheet } from "./workforceTypes";

function ScannedTable({ sheet }: { sheet: ExcelTimesheet }) {
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>Date</th>
          <th>Hours</th>
          <th>Notes</th>
        </tr>
      </thead>
      <tbody>
        {sheet.scanned_rows.map((row, index) => (
          <tr key={`${row.date}-${index}`}>
            <td>{row.date}</td>
            <td>{row.hours == null ? "" : Number(row.hours).toFixed(2)}</td>
            <td>{row.notes || ""}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function EmployeeTimesheetsGate() {
  const { session } = useAuth();
  const context = useQuery({
    queryKey: ["excel-timesheets", "context", session?.tenantSlug],
    queryFn: getExcelTimesheetContext,
    enabled: Boolean(session?.tenantSlug) || usesExcelTimesheet(session?.workforceType),
  });
  if (context.data) {
    return context.data.uses_excel ? <ExcelTimesheets /> : <ConsultantTimesheets />;
  }
  if (usesExcelTimesheet(session?.workforceType)) {
    return <ExcelTimesheets />;
  }
  if (context.isLoading) {
    return <p>Loading timesheets…</p>;
  }
  return <ConsultantTimesheets />;
}

export function ExcelTimesheets() {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const context = useQuery({
    queryKey: ["excel-timesheets", "context", session?.tenantSlug],
    queryFn: getExcelTimesheetContext,
    enabled: Boolean(session?.tenantSlug) || usesExcelTimesheet(session?.workforceType),
  });
  const sheets = useQuery({
    queryKey: ["excel-timesheets", "mine", session?.tenantSlug],
    queryFn: listMyExcelTimesheets,
    enabled: Boolean(session?.tenantSlug) || usesExcelTimesheet(session?.workforceType),
  });
  const download = useMutation({
    mutationFn: downloadExcelTemplate,
  });
  const upload = useMutation({
    mutationFn: () => {
      if (!file) throw new Error("Choose a filled Excel file");
      return uploadExcelTimesheet(file);
    },
    onSuccess: () => {
      setFile(null);
      void queryClient.invalidateQueries({ queryKey: ["excel-timesheets"] });
    },
  });

  const period = context.data
    ? `${context.data.period_start} – ${context.data.period_end}`
    : "";

  return (
    <section className="page-stack">
      <header className="page-header">
        <div>
          <h1>Timesheets</h1>
          <p>Download the Excel template, fill it, and upload the completed file.</p>
        </div>
      </header>
      {context.data && (
        <p>
          Dates on the template use {period}
          {context.data.period_source === "policy" ? " from the timing policy." : "."}
        </p>
      )}
      <div className="row-actions">
        <button
          type="button"
          onClick={() => download.mutate()}
          disabled={download.isPending || context.data?.template_ready === false}
        >
          {download.isPending ? "Preparing template…" : "Download Excel template"}
        </button>
      </div>
      {context.data?.template_ready === false && (
        <p className="error" role="alert">
          The GFT Excel template is not uploaded yet.
        </p>
      )}
      {download.error && (
        <p className="error" role="alert">
          {(download.error as Error).message}
        </p>
      )}
      <form
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault();
          upload.mutate();
        }}
      >
        <label className="field form-span">
          <span>Filled Excel timesheet</span>
          <input
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </label>
        <div className="form-actions form-span">
          <button type="submit" disabled={!file || upload.isPending}>
            {upload.isPending ? "Uploading…" : "Upload filled timesheet"}
          </button>
        </div>
      </form>
      {upload.error && (
        <p className="error" role="alert">
          {(upload.error as Error).message}
        </p>
      )}
      {upload.isSuccess && (
        <p className="success-note" role="status">
          Timesheet saved from the scanned Excel values.
        </p>
      )}
      <h2>Uploaded timesheets</h2>
      {(sheets.data ?? []).length === 0 && <p>No Excel timesheets uploaded yet.</p>}
      {(sheets.data ?? []).map((sheet) => (
        <article key={sheet.id} className="card">
          <h3>
            {sheet.period_start} – {sheet.period_end}
          </h3>
          <p className="file-name">{sheet.original_filename}</p>
          <ScannedTable sheet={sheet} />
        </article>
      ))}
    </section>
  );
}
