import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";

import {
  getPlatformExcelTemplate,
  listPlatformInhouseStudents,
  uploadPlatformExcelTemplate,
  type InhouseStudent,
} from "./api";

function typeLabel(value: string): string {
  if (value === "INHOUSE") return "Inhouse";
  if (value === "STUDENT") return "Student";
  return value;
}

function Details({ person }: { person: InhouseStudent }) {
  const profile = person.profile;
  const name =
    profile.preferred_name ||
    [profile.legal_first_name, profile.legal_last_name].filter(Boolean).join(" ") ||
    person.display_name;
  return (
    <dl className="profile-details">
      <div>
        <dt>Name</dt>
        <dd>{name}</dd>
      </div>
      <div>
        <dt>Employee number</dt>
        <dd>{profile.employee_number || "—"}</dd>
      </div>
      <div>
        <dt>Status</dt>
        <dd>{profile.status || person.status}</dd>
      </div>
      <div>
        <dt>Company</dt>
        <dd>{person.tenant_name}</dd>
      </div>
      <div>
        <dt>Work email</dt>
        <dd>{profile.work_email || person.email}</dd>
      </div>
      <div>
        <dt>Phone</dt>
        <dd>{profile.phone || "—"}</dd>
      </div>
      <div>
        <dt>Mailing address</dt>
        <dd>
          {[
            profile.address_line1,
            profile.address_line2,
            profile.city,
            profile.region,
            profile.postal_code,
            profile.country,
          ]
            .filter(Boolean)
            .join(", ") || "—"}
        </dd>
      </div>
    </dl>
  );
}

export function PlatformInhouseStudents() {
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const template = useQuery({
    queryKey: ["platform", "excel-template"],
    queryFn: getPlatformExcelTemplate,
  });
  const people = useQuery({
    queryKey: ["platform", "inhouse-students"],
    queryFn: listPlatformInhouseStudents,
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
    <section className="page-stack">
      <header className="page-header">
        <div>
          <h1>Inhouse and students</h1>
          <p>
            Upload the GFT Excel timesheet template and review Inhouse and Student details and
            timesheets.
          </p>
        </div>
        <Link to="/platform">Credentials</Link>
      </header>
      <article className="card">
        <h2>Excel template</h2>
        {template.data ? (
          <p>
            Current template: {template.data.original_filename} (
            {new Date(template.data.uploaded_at).toLocaleDateString("en-US")})
          </p>
        ) : (
          <p>No template uploaded yet.</p>
        )}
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
      <h2>People</h2>
      {(people.data ?? []).length === 0 && <p>No Inhouse employees or students yet.</p>}
      {(people.data ?? []).map((person) => (
        <article key={person.membership_id} className="card">
          <h3>
            {person.display_name} · {typeLabel(person.workforce_type)}
          </h3>
          <Details person={person} />
          <h4>Timesheets</h4>
          {person.timesheets.length === 0 && <p>No uploaded timesheet yet.</p>}
          {person.timesheets.map((sheet) => (
            <div key={sheet.id}>
              <p>
                {sheet.period_start} – {sheet.period_end} · {sheet.original_filename}
              </p>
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
                    <tr key={`${sheet.id}-${row.date}-${index}`}>
                      <td>{String(row.date ?? "")}</td>
                      <td>{row.hours == null ? "" : String(row.hours)}</td>
                      <td>{row.notes == null ? "" : String(row.notes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </article>
      ))}
    </section>
  );
}
