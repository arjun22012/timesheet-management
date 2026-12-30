import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";

import {
  getExcelTimesheetContext,
  getPlatformExcelTemplate,
  uploadPlatformExcelTemplate,
  type ExcelTimesheet,
  type InhouseStudent,
} from "./api";
import { formatTimestampDateUsa } from "./format";
import {
  comparePeriods,
  countLabel,
  isCurrentPeriod,
  peopleCompanyOptions,
  periodKey,
  PERSON_TYPE_OPTIONS,
  totalHours,
  useAddressFilters,
} from "./platformData";
import { ALL_COMPANIES, usePeople, type PeopleScope } from "./peopleScope";
import {
  EmptyState,
  FilterBar,
  FilterSelect,
  LoadError,
  Loading,
  PageHeader,
  Panel,
} from "./platformUi";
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
    <Panel title="Excel template" id="template">
      <div className="platform-panel-body platform-template">
        {template.isPending && <Loading>Loading template…</Loading>}
        {template.error && (
          <LoadError error={template.error} onRetry={() => void template.refetch()} />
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
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            upload.mutate(undefined, { onSuccess: () => form.reset() });
          }}
        >
          <label className="field">
            <span>Template file</span>
            <input
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
          </label>
          <button type="submit" disabled={!file || upload.isPending}>
            {upload.isPending ? "Uploading…" : "Upload template"}
          </button>
        </form>
        {upload.error && (
          <p className="error" role="alert">
            {upload.error.message}
          </p>
        )}
      </div>
    </Panel>
  );
}

/** A company sees whether the template exists; only the superadmin changes it. */
function TemplateStatus({ scope }: { scope: PeopleScope }) {
  const context = useQuery({
    queryKey: ["excel-template-status", ...scope.queryKey],
    queryFn: getExcelTimesheetContext,
  });
  return (
    <Panel title="Excel template">
      <div className="platform-panel-body">
        {context.isPending && <Loading>Checking the template…</Loading>}
        {context.error && (
          <LoadError error={context.error} onRetry={() => void context.refetch()} />
        )}
        {context.isSuccess && (
          <p>
            {context.data.template_ready
              ? "The Excel template is ready. Inhouse employees download it from their own Timesheets page."
              : "There is no Excel template yet. GFT uploads it for every company. Until then, Inhouse employees cannot download a timesheet."}
          </p>
        )}
      </div>
    </Panel>
  );
}

export function NoPeople({ scope }: { scope: PeopleScope }) {
  return (
    <p>
      {scope.oneCompany ? (
        <>
          No Inhouse employees yet. <Link to="/staff">Invite a user</Link> and choose Type Inhouse
          employee.
        </>
      ) : (
        <>
          No Inhouse employees or students yet. <Link to={scope.invitePath}>Invite a user</Link> and
          choose Type Inhouse or Student.
        </>
      )}
    </p>
  );
}

function PersonLink({ person, scope }: { person: InhouseStudent; scope: PeopleScope }) {
  const to = scope.oneCompany
    ? `/profile?membership=${encodeURIComponent(person.membership_id)}`
    : `${scope.peoplePath}/${person.membership_id}`;
  return <Link to={to}>{person.display_name}</Link>;
}

function SheetRow({
  person,
  sheet,
  scope,
}: {
  person: InhouseStudent;
  sheet: ExcelTimesheet;
  scope: PeopleScope;
}) {
  const [open, setOpen] = useState(false);
  const download = useMutation({
    mutationFn: () => scope.download(person.membership_id, sheet.id, sheet.original_filename),
  });
  const about = `${person.display_name}, ${sheet.period_start} to ${sheet.period_end}`;
  return (
    <>
      <tr>
        <td data-label="Person">
          <PersonLink person={person} scope={scope} />
          <span className="muted">{workforceTypeLabel(person.workforce_type)}</span>
        </td>
        {!scope.oneCompany && <td data-label="Company">{person.tenant_name}</td>}
        <td data-label="Period">
          {sheet.period_start} – {sheet.period_end}
        </td>
        <td data-label="Hours">{totalHours(sheet)}</td>
        <td data-label="File">
          {sheet.original_filename}
          <span className="muted">Uploaded {formatTimestampDateUsa(sheet.uploaded_at)}</span>
        </td>
        <td data-label="Actions">
          <div className="platform-row-actions" role="group" aria-label={about}>
            <button
              type="button"
              className="ghost-ink"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              {open ? "Hide entries" : "View entries"}
            </button>
            <button
              type="button"
              className="ghost-ink"
              disabled={download.isPending}
              onClick={() => download.mutate()}
            >
              {download.isPending ? "Downloading…" : "Download"}
            </button>
          </div>
          {download.error && (
            <p className="error" role="alert">
              {download.error.message}
            </p>
          )}
        </td>
      </tr>
      {open && (
        <tr className="platform-entries">
          <td colSpan={scope.oneCompany ? 5 : 6}>
            {sheet.scanned_rows.length === 0 ? (
              <p>No entries could be read from this file. Download it to see the original.</p>
            ) : (
              <table aria-label={`Entries for ${about}`}>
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
            )}
          </td>
        </tr>
      )}
    </>
  );
}

export function PlatformTimesheets({ scope = ALL_COMPANIES }: { scope?: PeopleScope }) {
  const filters = useAddressFilters();
  const people = usePeople(scope);
  const personId = filters.get("person");
  const type = filters.get("type");
  const company = scope.oneCompany ? "" : filters.get("company");
  const period = filters.get("period");

  const all = people.data ?? [];
  const inScope = all.filter(
    (person) =>
      (!personId || person.membership_id === personId) &&
      (!type || person.workforce_type === type) &&
      (!company || person.tenant_slug === company),
  );
  const inPeriod = (sheet: ExcelTimesheet) =>
    !period || (period === "current" ? isCurrentPeriod(sheet) : periodKey(sheet) === period);
  const uploads = inScope
    .flatMap((person) => person.timesheets.filter(inPeriod).map((sheet) => ({ person, sheet })))
    .sort(
      (a, b) =>
        comparePeriods(a.sheet, b.sheet) ||
        a.person.display_name.localeCompare(b.person.display_name),
    );
  const missing = inScope.filter((person) => !person.timesheets.some(inPeriod));
  const periods = new Map(
    all
      .flatMap((person) => person.timesheets)
      .sort(comparePeriods)
      .map((sheet) => [periodKey(sheet), `${sheet.period_start} – ${sheet.period_end}`]),
  );
  const personGone =
    people.isSuccess && personId && !all.some((person) => person.membership_id === personId);

  return (
    <section className="page-stack platform-page">
      <PageHeader
        icon={scope.timesheetsPath}
        title={scope.oneCompany ? "Inhouse employee timesheets" : "Timesheets"}
        description={
          scope.oneCompany
            ? "Excel timesheets your Inhouse employees upload."
            : "The Excel template, and the timesheets Inhouse employees and students upload."
        }
      />
      {scope.oneCompany ? <TemplateStatus scope={scope} /> : <ExcelTemplateCard />}
      <FilterBar
        count={people.isSuccess ? countLabel(uploads.length, "timesheet", "timesheets") : undefined}
        onClear={
          personId || type || company || period
            ? () => filters.set({ person: "", type: "", company: "", period: "" })
            : undefined
        }
      >
        <FilterSelect
          label="Person"
          all="Everyone"
          value={personId}
          options={all
            .map((person) => ({ value: person.membership_id, label: person.display_name }))
            .sort((a, b) => a.label.localeCompare(b.label))}
          onChange={(value) => filters.set({ person: value })}
        />
        {!scope.oneCompany && (
          <FilterSelect
            label="Type"
            all="Inhouse and students"
            value={type}
            options={PERSON_TYPE_OPTIONS}
            onChange={(value) => filters.set({ type: value })}
          />
        )}
        {!scope.oneCompany && (
          <FilterSelect
            label="Company"
            all="All companies"
            value={company}
            options={peopleCompanyOptions(all)}
            onChange={(value) => filters.set({ company: value })}
          />
        )}
        <FilterSelect
          label="Period"
          all="Any period"
          value={period}
          options={[
            { value: "current", label: "Current period" },
            ...[...periods].map(([value, label]) => ({ value, label })),
          ]}
          onChange={(value) => filters.set({ period: value })}
        />
      </FilterBar>
      <Panel title="Uploaded timesheets">
        {people.isPending && <Loading>Loading timesheets…</Loading>}
        {people.error && <LoadError error={people.error} onRetry={() => void people.refetch()} />}
        {people.isSuccess && uploads.length === 0 && (
          <EmptyState>
            {all.length === 0 ? (
              <NoPeople scope={scope} />
            ) : personGone ? (
              <>
                <p>This person is no longer listed.</p>
                <Link to={scope.timesheetsPath}>Show everyone</Link>
              </>
            ) : (
              <p>No uploaded timesheet matches these filters.</p>
            )}
          </EmptyState>
        )}
        {uploads.length > 0 && (
          <table className="data-table platform-table">
            <thead>
              <tr>
                <th scope="col">Person</th>
                {!scope.oneCompany && <th scope="col">Company</th>}
                <th scope="col">Period</th>
                <th scope="col">Hours</th>
                <th scope="col">File</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {uploads.map(({ person, sheet }) => (
                <SheetRow key={sheet.id} person={person} sheet={sheet} scope={scope} />
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      {missing.length > 0 && (
        <Panel
          title={period ? "No timesheet for this period" : "No timesheet uploaded yet"}
          note={countLabel(missing.length, "person", "people")}
        >
          <p className="platform-panel-body muted">
            They sign in, open Timesheets, download the template, fill it in and upload it.
          </p>
          <ul className="platform-list">
            {missing.map((person) => (
              <li key={person.membership_id}>
                <PersonLink person={person} scope={scope} />
                <span className="muted">
                  {workforceTypeLabel(person.workforce_type)}
                  {!scope.oneCompany && ` · ${person.tenant_name}`}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </section>
  );
}
