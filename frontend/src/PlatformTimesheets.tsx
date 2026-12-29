import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";

import {
  downloadPlatformExcelTimesheet,
  getPlatformExcelTemplate,
  listPlatformInhouseStudents,
  uploadPlatformExcelTemplate,
  type ExcelTimesheet,
  type InhouseStudent,
} from "./api";
import { formatTimestampDateUsa } from "./format";
import { workforceTypeLabel } from "./workforceTypes";

export function ExcelTemplateCard() {
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const template = useQuery({
    queryKey: ["platform", "excel-template"],
    queryFn: getPlatformExcelTemplate,
  });
  const upload = useMutation({
    mutationFn: () => {
      if (!file) throw new Error("Choose an Excel template");
      return uploadPlatformExcelTemplate(file);
    },
    onSuccess: () => {
      setFile(null);
      void queryClient.invalidateQueries({ queryKey: ["platform", "excel-template"] });
    },
  });

  return (
    <article className="card form-section" id="template">
      <div className="form-section-heading">
        <h2>Excel template</h2>
      </div>
      {template.isLoading && <p className="muted">Loading template…</p>}
      {template.error && (
        <p className="error" role="alert">
          {(template.error as Error).message}
        </p>
      )}
      {template.isSuccess &&
        (template.data ? (
          <p className="file-name">
            Current template: {template.data.original_filename} (
            {formatTimestampDateUsa(template.data.uploaded_at)}). A new upload replaces it.
          </p>
        ) : (
          <p>
            No template uploaded yet. Choose the GFT Excel file below and select Upload template.
            Until then, Inhouse employees and students cannot download a timesheet.
          </p>
        ))}
      <form
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault();
          upload.mutate();
        }}
      >
        <label className="field form-span">
          <span>Template file</span>
          <input
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </label>
        <div className="form-actions form-span">
          <button type="submit" disabled={!file || upload.isPending}>
            {upload.isPending ? "Uploading…" : "Upload template"}
          </button>
        </div>
      </form>
      {upload.error && (
        <p className="error" role="alert">
          {(upload.error as Error).message}
        </p>
      )}
    </article>
  );
}

export function NoPeople() {
  return (
    <p>
      No Inhouse employees or students yet. <Link to="/platform/invite">Invite a user</Link> and
      choose Type Inhouse or Student.
    </p>
  );
}

function Sheet({ sheet }: { sheet: ExcelTimesheet }) {
  const download = useMutation({
    mutationFn: () => downloadPlatformExcelTimesheet(sheet.id, sheet.original_filename),
  });
  return (
    <div className="platform-sheet">
      <div className="platform-sheet-head">
        <p>
          {sheet.period_start} – {sheet.period_end} · {sheet.original_filename}
        </p>
        <button
          type="button"
          className="secondary"
          disabled={download.isPending}
          onClick={() => download.mutate()}
        >
          Download
        </button>
      </div>
      {download.error && (
        <p className="error" role="alert">
          {(download.error as Error).message}
        </p>
      )}
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Hours</th>
              <th scope="col">Notes</th>
            </tr>
          </thead>
          <tbody>
            {sheet.scanned_rows.map((row, index) => (
              <tr key={`${row.date}-${index}`}>
                <td>{row.date}</td>
                <td>{row.hours ?? ""}</td>
                <td>{row.notes ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function PersonTimesheets({ person }: { person: InhouseStudent }) {
  if (person.timesheets.length === 0) {
    return (
      <p>
        No timesheet uploaded yet. {person.display_name} signs in, opens Timesheets, downloads the
        template, fills it in and uploads it.
      </p>
    );
  }
  return (
    <div>
      {person.timesheets.map((sheet) => (
        <Sheet key={sheet.id} sheet={sheet} />
      ))}
    </div>
  );
}

export function PlatformTimesheets() {
  const [searchParams] = useSearchParams();
  const selected = searchParams.get("person");
  const people = useQuery({
    queryKey: ["platform", "inhouse-students"],
    queryFn: listPlatformInhouseStudents,
    staleTime: 0,
  });
  const rows = (people.data ?? []).filter(
    (person) => !selected || person.membership_id === selected,
  );

  return (
    <section className="page-stack">
      <header className="staff-welcome">
        <h1>Timesheets</h1>
        <p>Excel timesheets from Inhouse employees and students.</p>
      </header>
      <ExcelTemplateCard />
      {selected && <Link to="/platform/timesheets">Show everyone</Link>}
      {people.isLoading && <p className="muted">Loading timesheets…</p>}
      {people.error && (
        <p className="error" role="alert">
          {(people.error as Error).message}
        </p>
      )}
      {people.isSuccess && people.data.length === 0 && <NoPeople />}
      {people.isSuccess && people.data.length > 0 && rows.length === 0 && (
        <p>This person is no longer listed.</p>
      )}
      {rows.map((person) => (
        <article key={person.membership_id} className="card form-section">
          <div className="form-section-heading">
            <h2>{person.display_name}</h2>
            <p>
              {workforceTypeLabel(person.workforce_type)} · {person.tenant_name}
            </p>
          </div>
          <Link to={`/platform/inhouse-students/${person.membership_id}`}>Open details</Link>
          <PersonTimesheets person={person} />
        </article>
      ))}
    </section>
  );
}
