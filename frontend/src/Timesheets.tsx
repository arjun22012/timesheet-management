import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import {
  correctTimesheet,
  createTimesheetPolicy,
  createTimesheetSetup,
  ensureTimesheetPeriod,
  getTimesheet,
  getTimesheetDashboard,
  inviteTimesheetWorker,
  listStaff,
  listTimesheetAssignments,
  listTimesheetNotifications,
  listTimesheetPolicies,
  listTimesheetReviews,
  listTimesheetSetups,
  listTimesheetVersions,
  listTimesheets,
  reviewTimesheet,
  runTimesheetReminders,
  saveTimesheetEntries,
  submitTimesheet,
  type StaffMember,
  type TimesheetDetail,
  type TimesheetEntry,
  uploadTimesheetDocument,
  withdrawTimesheet,
} from "./api";
import { useAuth } from "./auth";

const CLIENT_REVIEWER_ROLES = new Set(["CLIENT_REVIEWER"]);
const EMPLOYER_REVIEWER_ROLES = new Set([
  "COMPANY_ADMIN",
  "OPERATIONS_MANAGER",
  "TIMESHEET_APPROVER",
  "COMPLIANCE_MANAGER",
]);

function reviewerOptions(members: StaffMember[] | undefined, roles: Set<string>) {
  return (members ?? []).filter(
    (member) => member.status === "ACTIVE" && roles.has(member.role.toUpperCase()),
  );
}

function datesBetween(start: string, end: string): string[] {
  const values: string[] = [];
  const current = new Date(`${start}T00:00:00Z`);
  const final = new Date(`${end}T00:00:00Z`);
  while (current <= final) {
    values.push(current.toISOString().slice(0, 10));
    current.setUTCDate(current.getUTCDate() + 1);
  }
  return values;
}

function weekdayEntries(periodStart: string, periodEnd: string): TimesheetEntry[] {
  return datesBetween(periodStart, periodEnd)
    .filter((value) => {
      const day = new Date(`${value}T00:00:00Z`).getUTCDay();
      return day !== 0 && day !== 6;
    })
    .map((work_date) => ({
      id: "",
      work_date,
      regular_minutes: 480,
      overtime_minutes: 0,
      other_minutes: 0,
      description: "",
      project_code: "",
    }));
}

function Editor({
  sheet,
  userEmail,
  onChanged,
}: {
  sheet: TimesheetDetail;
  userEmail: string;
  onChanged: (sheet: TimesheetDetail) => void;
}) {
  const [entries, setEntries] = useState<TimesheetEntry[]>(() =>
    sheet.entries.length ? sheet.entries : weekdayEntries(sheet.period_start, sheet.period_end),
  );
  const [anchorEtag, setAnchorEtag] = useState(sheet.etag);
  const [draftReady, setDraftReady] = useState(sheet.version.total_minutes > 0);

  useEffect(() => {
    setEntries(
      sheet.entries.length ? sheet.entries : weekdayEntries(sheet.period_start, sheet.period_end),
    );
    setAnchorEtag(sheet.etag);
    setDraftReady(sheet.version.total_minutes > 0 || sheet.entries.length > 0);
  }, [sheet.version.id, sheet.etag, sheet.period_start, sheet.period_end, sheet.entries, sheet.version.total_minutes]);

  const workingSheet = sheet.etag === anchorEtag ? sheet : { ...sheet, etag: anchorEtag };

  const save = useMutation({
    mutationFn: () =>
      saveTimesheetEntries(
        workingSheet,
        entries.map((entry) => ({
          work_date: entry.work_date,
          regular_minutes: entry.regular_minutes,
          overtime_minutes: entry.overtime_minutes,
          other_minutes: entry.other_minutes,
          description: entry.description,
          project_code: entry.project_code,
        })),
        userEmail,
      ),
    onSuccess: (detail) => {
      setAnchorEtag(detail.etag);
      setDraftReady(detail.version.total_minutes > 0);
      onChanged(detail);
    },
  });
  const submit = useMutation({
    mutationFn: () => submitTimesheet({ ...sheet, etag: anchorEtag }, userEmail),
    onSuccess: onChanged,
  });
  const upload = useMutation({
    mutationFn: (file: File) => uploadTimesheetDocument(sheet.id, file, userEmail),
  });

  const editable = sheet.version.state === "DRAFT";

  return (
    <div className="timesheet-editor">
      <div className="panel-header">
        <div>
          <h3>
            Version {sheet.version.version_number} · {sheet.version.state}
          </h3>
          <p className="muted">
            {(sheet.version.total_minutes / 60).toFixed(2)} recorded hours
            {editable ? " · edit weekdays below, then save before submit" : ""}
          </p>
        </div>
      </div>

      {editable ? (
        <>
          <div className="entry-grid">
            {entries.map((entry, index) => (
              <article className="entry-card" key={entry.work_date}>
                <strong>{entry.work_date}</strong>
                <label className="field">
                  <span>Regular hours</span>
                  <input
                    type="number"
                    min={0}
                    step={0.25}
                    value={entry.regular_minutes / 60}
                    onChange={(event) => {
                      const next = [...entries];
                      next[index] = {
                        ...entry,
                        regular_minutes: Math.round(Number(event.target.value) * 60),
                      };
                      setEntries(next);
                    }}
                  />
                </label>
                <label className="field">
                  <span>Overtime hours</span>
                  <input
                    type="number"
                    min={0}
                    step={0.25}
                    value={entry.overtime_minutes / 60}
                    onChange={(event) => {
                      const next = [...entries];
                      next[index] = {
                        ...entry,
                        overtime_minutes: Math.round(Number(event.target.value) * 60),
                      };
                      setEntries(next);
                    }}
                  />
                </label>
                <label className="field">
                  <span>Notes</span>
                  <input
                    value={entry.description ?? ""}
                    onChange={(event) => {
                      const next = [...entries];
                      next[index] = { ...entry, description: event.target.value };
                      setEntries(next);
                    }}
                  />
                </label>
                <label className="field">
                  <span>Project code</span>
                  <input
                    value={entry.project_code ?? ""}
                    onChange={(event) => {
                      const next = [...entries];
                      next[index] = { ...entry, project_code: event.target.value };
                      setEntries(next);
                    }}
                  />
                </label>
              </article>
            ))}
          </div>
          <label className="field">
            <span>Supporting PDF or image</span>
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) upload.mutate(file);
              }}
            />
          </label>
          <div className="button-row">
            <button type="button" onClick={() => save.mutate()} disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save draft"}
            </button>
            <button
              type="button"
              onClick={() => submit.mutate()}
              disabled={submit.isPending || !draftReady}
              title={!draftReady ? "Save a populated draft before submitting" : undefined}
            >
              {submit.isPending ? "Submitting…" : "Submit for review"}
            </button>
          </div>
          {upload.isSuccess && <p className="success-note">Supporting document uploaded.</p>}
        </>
      ) : (
        <p className="muted">This version is locked. Use withdraw or correction when available.</p>
      )}

      {(save.error || submit.error || upload.error) && (
        <p className="error" role="alert">
          {(save.error || submit.error || upload.error)?.message}
        </p>
      )}
    </div>
  );
}

export function Timesheets() {
  const queryClient = useQueryClient();
  const { session } = useAuth();
  const userEmail = session?.email ?? "";
  const persona = session?.persona;
  const role = (session?.membershipRole ?? "").toUpperCase();
  const isAdmin = persona === "company_admin" || role === "OPERATIONS_MANAGER";
  const isEmployee = persona === "employee" || role === "WORKER";
  const isReviewer =
    persona === "timesheet_reviewer" ||
    role === "CLIENT_REVIEWER" ||
    role === "TIMESHEET_APPROVER";

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reviewComment, setReviewComment] = useState("");
  const [periodDate, setPeriodDate] = useState(() => new Date().toISOString().slice(0, 10));

  const enabled = Boolean(userEmail && session?.tenantSlug);

  const dashboard = useQuery({
    queryKey: ["timesheet-dashboard", userEmail, session?.tenantSlug],
    queryFn: () => getTimesheetDashboard(userEmail),
    enabled,
  });
  const sheets = useQuery({
    queryKey: ["timesheets", userEmail, session?.tenantSlug],
    queryFn: () => listTimesheets(userEmail),
    enabled,
  });
  const selected = useQuery({
    queryKey: ["timesheet", selectedId, userEmail],
    queryFn: () => getTimesheet(selectedId!, userEmail),
    enabled: Boolean(selectedId && enabled),
  });
  const policies = useQuery({
    queryKey: ["timesheet-policies", userEmail, session?.tenantSlug],
    queryFn: () => listTimesheetPolicies(userEmail),
    enabled: enabled && isAdmin,
  });
  const setups = useQuery({
    queryKey: ["timesheet-setups", userEmail, session?.tenantSlug],
    queryFn: () => listTimesheetSetups(userEmail),
    enabled,
  });
  const assignments = useQuery({
    queryKey: ["timesheet-assignments", userEmail, session?.tenantSlug],
    queryFn: () => listTimesheetAssignments(userEmail),
    enabled: enabled && isAdmin,
  });
  const staff = useQuery({
    queryKey: ["staff", userEmail, session?.tenantSlug],
    queryFn: () => listStaff(userEmail),
    enabled: enabled && isAdmin,
  });
  const clientReviewers = useMemo(
    () => reviewerOptions(staff.data, CLIENT_REVIEWER_ROLES),
    [staff.data],
  );
  const employerReviewers = useMemo(
    () => reviewerOptions(staff.data, EMPLOYER_REVIEWER_ROLES),
    [staff.data],
  );
  const versions = useQuery({
    queryKey: ["timesheet-versions", selectedId, userEmail],
    queryFn: () => listTimesheetVersions(selectedId!, userEmail),
    enabled: Boolean(selectedId),
  });
  const reviews = useQuery({
    queryKey: ["timesheet-reviews", selectedId, userEmail],
    queryFn: () => listTimesheetReviews(selectedId!, userEmail),
    enabled: Boolean(selectedId),
  });
  const notifications = useQuery({
    queryKey: ["timesheet-notifications", userEmail, session?.tenantSlug],
    queryFn: () => listTimesheetNotifications(userEmail),
    enabled,
  });

  const mySetups = useMemo(() => setups.data ?? [], [setups.data]);

  const refresh = (detail?: TimesheetDetail) => {
    if (detail) {
      queryClient.setQueryData(["timesheet", detail.id, userEmail], detail);
      setSelectedId(detail.id);
    }
    queryClient.invalidateQueries({ queryKey: ["timesheets"] });
    queryClient.invalidateQueries({ queryKey: ["timesheet-dashboard"] });
    queryClient.invalidateQueries({ queryKey: ["timesheet-versions"] });
    queryClient.invalidateQueries({ queryKey: ["timesheet-reviews"] });
    queryClient.invalidateQueries({ queryKey: ["timesheet-notifications"] });
    queryClient.invalidateQueries({ queryKey: ["timesheet-setups"] });
  };

  const period = useMutation({
    mutationFn: ({ setupId, anchor }: { setupId: string; anchor: string }) =>
      ensureTimesheetPeriod(setupId, anchor, userEmail),
    onSuccess: (detail) => refresh(detail),
  });
  const review = useMutation({
    mutationFn: (decision: "APPROVE" | "REJECT") =>
      reviewTimesheet(selected.data!, decision, reviewComment, userEmail),
    onSuccess: refresh,
  });
  const withdraw = useMutation({
    mutationFn: () => withdrawTimesheet(selected.data!, userEmail),
    onSuccess: refresh,
  });
  const correction = useMutation({
    mutationFn: () => correctTimesheet(selected.data!, userEmail),
    onSuccess: refresh,
  });

  if (!session) {
    return (
      <section className="page-stack">
        <div className="page-heading">
          <p className="eyebrow">Time operations</p>
          <h1>Timesheet workspace</h1>
          <p>Sign in to view or submit timesheets for your company workspace.</p>
        </div>
      </section>
    );
  }

  return (
    <section className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Time operations</p>
        <h1>{isEmployee ? "My timesheets" : "Timesheet workspace"}</h1>
        <p>
          {isEmployee
            ? "Open a pay period, enter hours, save your draft, then submit for review."
            : isReviewer
              ? "Review submitted timesheets for your assigned projects."
              : "Configure policies and project setups, then monitor submissions."}
        </p>
        <p className="session-inline">Signed in as {userEmail}</p>
      </div>

      <div className="workspace-grid">
        <div className="card form-section">
          <div className="form-section-heading">
            <h2>1. Summary</h2>
            <p className="muted">Setups, pending work, and review load.</p>
          </div>
          <div className="metric-grid compact-metrics">
            <article className="metric-tile">
              <p className="metric-label">Active setups</p>
              <p className="metric-value">{dashboard.data?.active_setups.length ?? 0}</p>
            </article>
            <article className="metric-tile">
              <p className="metric-label">Pending</p>
              <p className="metric-value">{dashboard.data?.pending_timesheets.length ?? 0}</p>
            </article>
            <article className="metric-tile">
              <p className="metric-label">Review queue</p>
              <p className="metric-value">{dashboard.data?.review_queue.length ?? 0}</p>
            </article>
            <article className="metric-tile">
              <p className="metric-label">Alerts</p>
              <p className="metric-value">{notifications.data?.length ?? 0}</p>
            </article>
          </div>
          {(dashboard.error || sheets.error || setups.error) && (
            <p className="error" role="alert">
              {(dashboard.error || sheets.error || setups.error)?.message}
            </p>
          )}
        </div>

        <div className="card form-section">
          <div className="form-section-heading">
            <h2>2. {isEmployee ? "Open a period" : "Project setups"}</h2>
            <p className="muted">
              {isEmployee
                ? "Choose a pay period date and open your timesheet."
                : "Policies and employee–project timing setups."}
            </p>
          </div>
          {mySetups.length === 0 && (
            <p className="muted">
              {isEmployee
                ? "No timesheet setup is linked to your account yet. Ask your company administrator to assign you to a project and create a timesheet setup using your work email."
                : "Create a timing policy and connect an employee–project assignment to begin."}
            </p>
          )}
          {mySetups.length > 0 && (
            <div className="stack-gap">
              {(isEmployee || isAdmin) && (
                <label className="field">
                  <span>Period date</span>
                  <input
                    type="date"
                    value={periodDate}
                    onChange={(event) => setPeriodDate(event.target.value)}
                  />
                </label>
              )}
              {mySetups.map((setup) => (
                <div className="list-row" key={setup.id}>
                  <div>
                    <strong>Setup {setup.id.slice(0, 8)}</strong>
                    <p className="muted">
                      Project {setup.project_id.slice(0, 8)} · effective {setup.effective_start}
                      {setup.effective_end ? ` → ${setup.effective_end}` : ""}
                    </p>
                  </div>
                  {(isEmployee || isAdmin) && (
                    <button
                      type="button"
                      disabled={period.isPending || !periodDate}
                      onClick={() => period.mutate({ setupId: setup.id, anchor: periodDate })}
                    >
                      Open period
                    </button>
                  )}
                </div>
              ))}
              {period.error && (
                <p className="error" role="alert">
                  {period.error.message}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="card form-section">
        <div className="form-section-heading">
          <h2>3. Timesheets</h2>
          <p className="muted">Open a sheet to enter hours or review status.</p>
        </div>
        {sheets.isLoading && <p className="muted">Loading timesheets…</p>}
        {sheets.data?.length === 0 && (
          <p className="muted">No timesheets yet. Open a period from an active setup above.</p>
        )}
        <div className="stack-gap">
          {sheets.data?.map((sheet) => (
            <article className="list-row" key={sheet.id}>
              <div>
                <span className={`badge ${sheet.status.toLowerCase()}`}>{sheet.status}</span>
                <h3>
                  {sheet.period_start} – {sheet.period_end}
                </h3>
              </div>
              <button type="button" className="ghost-ink" onClick={() => setSelectedId(sheet.id)}>
                {selectedId === sheet.id ? "Selected" : "Open"}
              </button>
            </article>
          ))}
        </div>
      </div>

      {selected.data && (
        <div className="card form-section">
          <div className="panel-header">
            <div className="form-section-heading">
              <h2>4. {selected.data.period_start} – {selected.data.period_end}</h2>
              <p className="muted">Status {selected.data.status}</p>
            </div>
          </div>
          <Editor
            key={selected.data.version.id}
            sheet={selected.data}
            userEmail={userEmail}
            onChanged={refresh}
          />
          {isEmployee && ["SUBMITTED", "IN_REVIEW"].includes(selected.data.status) && (
            <button
              type="button"
              className="secondary"
              onClick={() => withdraw.mutate()}
              disabled={withdraw.isPending}
            >
              Withdraw into new draft
            </button>
          )}
          {selected.data.status === "APPROVED" && (isEmployee || isAdmin) && (
            <button
              type="button"
              className="secondary"
              onClick={() => correction.mutate()}
              disabled={correction.isPending}
            >
              Create correction version
            </button>
          )}
          {isReviewer && ["SUBMITTED", "IN_REVIEW"].includes(selected.data.status) && (
            <div className="review-actions">
              <label>
                Review comment
                <textarea
                  value={reviewComment}
                  onChange={(event) => setReviewComment(event.target.value)}
                />
              </label>
              <div className="button-row">
                <button type="button" onClick={() => review.mutate("APPROVE")}>
                  Approve
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={reviewComment.length < 3}
                  onClick={() => review.mutate("REJECT")}
                >
                  Reject
                </button>
              </div>
            </div>
          )}
          <h3>Version history</h3>
          <p className="muted">
            {versions.data
              ?.map((item) => `v${item.version_number} ${item.state} (${item.total_minutes / 60}h)`)
              .join(" · ") || "None"}
          </p>
          <h3>Review history</h3>
          <p className="muted">{reviews.data?.length ?? 0} recorded decision(s)</p>
          {(review.error || withdraw.error || correction.error) && (
            <p className="error" role="alert">
              {(review.error || withdraw.error || correction.error)?.message}
            </p>
          )}
        </div>
      )}

      {isAdmin && (
        <div className="workspace-grid">
          <form
            className="card form-section form-grid"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              createTimesheetPolicy(
                {
                  name: data.get("name"),
                  cadence: data.get("cadence"),
                  timezone: "Europe/London",
                  week_start: 0,
                  increment_minutes: 15,
                  standard_weekly_minutes: 2400,
                  standard_work_days: 5,
                  standard_daily_minutes: 480,
                  maximum_daily_minutes: 960,
                  maximum_weekly_minutes: 4800,
                  notes_required: false,
                  project_code_required: false,
                  submission_deadline_days: 2,
                  grace_period_days: 1,
                  reminder_days: [2, 1, 0],
                  late_behavior: "ALLOW_WITH_WARNING",
                  approval_route: "CLIENT_THEN_EMPLOYER",
                  allow_withdrawal: true,
                },
                userEmail,
              ).then(() => queryClient.invalidateQueries({ queryKey: ["timesheet-policies"] }));
            }}
          >
            <div className="form-section-heading">
              <h2>5. Timing policy</h2>
              <p className="muted">Cadence and hour limits for new setups.</p>
            </div>
            <label className="field">
              <span>Name</span>
              <input name="name" required />
            </label>
            <label className="field">
              <span>Cadence</span>
              <select name="cadence">
                <option>WEEKLY</option>
                <option>BIWEEKLY</option>
                <option>MONTHLY</option>
              </select>
            </label>
            <button type="submit">Create policy (40h / 5d defaults)</button>
          </form>

          <form
            className="card form-section form-grid"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              createTimesheetSetup(
                {
                  worker_project_assignment_id: data.get("assignment_id"),
                  policy_id: data.get("policy_id"),
                  effective_start: data.get("effective_start"),
                  effective_end: data.get("effective_end") || null,
                  client_reviewer_email: data.get("client_reviewer_email"),
                  employer_reviewer_email: data.get("employer_reviewer_email"),
                },
                userEmail,
              ).then(() => queryClient.invalidateQueries({ queryKey: ["timesheet-setups"] }));
            }}
          >
            <div className="form-section-heading">
              <h2>6. Connect assignment</h2>
              <p className="muted">
                Match the employee portal user by work email after assigning them to a project.
                Reviewers must already be active staff members.
              </p>
            </div>
            <label className="field">
              <span>Employee / project assignment</span>
              <select name="assignment_id" required>
                <option value="">Select assignment</option>
                {assignments.data?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.role_title} · {item.start_date}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Policy</span>
              <select name="policy_id" required>
                <option value="">Select policy</option>
                {policies.data?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Effective start</span>
              <input name="effective_start" type="date" required />
            </label>
            <label className="field">
              <span>Effective end</span>
              <input name="effective_end" type="date" />
            </label>
            <label className="field">
              <span>Client reviewer</span>
              <select name="client_reviewer_email" required defaultValue="">
                <option value="" disabled>
                  {clientReviewers.length ? "Select client reviewer" : "No active client reviewers — invite via Staff first"}
                </option>
                {clientReviewers.map((member) => (
                  <option key={member.membership_id} value={member.email}>
                    {member.display_name} · {member.email}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Employer reviewer</span>
              <select name="employer_reviewer_email" required defaultValue={userEmail}>
                <option value="" disabled>
                  {employerReviewers.length ? "Select employer reviewer" : "No active employer reviewers"}
                </option>
                {employerReviewers.map((member) => (
                  <option key={member.membership_id} value={member.email}>
                    {member.display_name} · {member.email}
                  </option>
                ))}
              </select>
            </label>
            {staff.isError && (
              <p className="error form-span" role="alert">
                Could not load staff reviewers. Open Staff and ensure reviewers are invited and active.
              </p>
            )}
            <button type="submit" disabled={!clientReviewers.length || !employerReviewers.length}>
              Create setup
            </button>
          </form>

          <div className="card form-section stack-gap">
            <div className="form-section-heading">
              <h2>7. Invitations and reminders</h2>
              <p className="muted">Invite workers and send period reminders.</p>
            </div>
            {setups.data?.map((setup) => (
              <button
                type="button"
                key={setup.id}
                onClick={() =>
                  inviteTimesheetWorker(setup.id, "Employee", userEmail).then((result) =>
                    window.alert(
                      result.email_sent
                        ? `Invitation sent to ${result.email}`
                        : result.invite_url
                          ? `Share link: ${result.invite_url}`
                          : `Invitation created for ${result.email}`,
                    ),
                  )
                }
              >
                Invite portal user for setup {setup.id.slice(0, 8)}
              </button>
            ))}
            <button
              type="button"
              className="secondary"
              onClick={() => runTimesheetReminders(userEmail)}
            >
              Run due / overdue reminders
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
