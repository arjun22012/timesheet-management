import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import {
  correctTimesheet,
  createTimesheetPolicy,
  createTimesheetSetup,
  ensureTimesheetPeriod,
  getTimesheet,
  getTimesheetDashboard,
  inviteTimesheetWorker,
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
  type TimesheetDetail,
  type TimesheetEntry,
  uploadTimesheetDocument,
  withdrawTimesheet,
} from "./api";
import { useAuth } from "./auth";

const identities = {
  administrator: "owner@acme.local",
  employee: "avery.worker@example.com",
  clientReviewer: "client-reviewer@acme-demo.local",
  employerReviewer: "approver@acme-demo.local",
};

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

function Editor({
  sheet,
  userEmail,
  onChanged,
}: {
  sheet: TimesheetDetail;
  userEmail: string;
  onChanged: (sheet: TimesheetDetail) => void;
}) {
  const initialEntries = sheet.entries.length
    ? sheet.entries
    : datesBetween(sheet.period_start, sheet.period_end)
        .filter((value) => new Date(`${value}T00:00:00Z`).getUTCDay() % 6 !== 0)
        .map((work_date) => ({
          id: "",
          work_date,
          regular_minutes: 480,
          overtime_minutes: 0,
          other_minutes: 0,
          description: "",
          project_code: "",
        }));
  const [entries, setEntries] = useState<TimesheetEntry[]>(initialEntries);
  const save = useMutation({
    mutationFn: () =>
      saveTimesheetEntries(
        sheet,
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
    onSuccess: onChanged,
  });
  const submit = useMutation({
    mutationFn: () => submitTimesheet(sheet, userEmail),
    onSuccess: onChanged,
  });
  const upload = useMutation({
    mutationFn: (file: File) => uploadTimesheetDocument(sheet.id, file, userEmail),
  });

  return (
    <div>
      <h3>Version {sheet.version.version_number} · {sheet.version.state}</h3>
      <p>{sheet.version.total_minutes / 60} recorded hours · ETag {sheet.etag}</p>
      {sheet.version.state === "DRAFT" && (
        <>
          <div className="entry-grid">
            {entries.map((entry, index) => (
              <div className="application" key={entry.work_date}>
                <strong>{entry.work_date}</strong>
                <label>Regular hours
                  <input
                    type="number"
                    step="0.25"
                    value={entry.regular_minutes / 60}
                    onChange={(event) => {
                      const next = [...entries];
                      next[index] = { ...entry, regular_minutes: Number(event.target.value) * 60 };
                      setEntries(next);
                    }}
                  />
                </label>
                <label>Overtime hours
                  <input
                    type="number"
                    step="0.25"
                    value={entry.overtime_minutes / 60}
                    onChange={(event) => {
                      const next = [...entries];
                      next[index] = { ...entry, overtime_minutes: Number(event.target.value) * 60 };
                      setEntries(next);
                    }}
                  />
                </label>
                <label>Notes
                  <input
                    value={entry.description ?? ""}
                    onChange={(event) => {
                      const next = [...entries];
                      next[index] = { ...entry, description: event.target.value };
                      setEntries(next);
                    }}
                  />
                </label>
                <label>Project code
                  <input
                    value={entry.project_code ?? ""}
                    onChange={(event) => {
                      const next = [...entries];
                      next[index] = { ...entry, project_code: event.target.value };
                      setEntries(next);
                    }}
                  />
                </label>
              </div>
            ))}
          </div>
          <label className="field">Supporting PDF/image
            <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) upload.mutate(file);
            }} />
          </label>
          <div className="button-row">
            <button onClick={() => save.mutate()} disabled={save.isPending}>Save draft</button>
            <button onClick={() => submit.mutate()} disabled={submit.isPending}>Submit</button>
          </div>
        </>
      )}
      {(save.error || submit.error || upload.error) && (
        <p className="error">{(save.error || submit.error || upload.error)?.message}</p>
      )}
    </div>
  );
}

export function Timesheets() {
  const queryClient = useQueryClient();
  const { session } = useAuth();
  const defaultIdentity = useMemo<keyof typeof identities>(() => {
    if (session?.persona === "company_admin") return "administrator";
    if (session?.persona === "timesheet_reviewer") {
      return session.email.includes("approver") ? "employerReviewer" : "clientReviewer";
    }
    return "employee";
  }, [session]);
  const [identity, setIdentity] = useState<keyof typeof identities>(defaultIdentity);
  const userEmail = session?.email ?? identities[identity];
  const lockedToSession = Boolean(session && session.persona !== "company_admin");
  const isAdmin = lockedToSession
    ? session?.persona === "company_admin"
    : identity === "administrator";
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reviewComment, setReviewComment] = useState("");
  const dashboard = useQuery({
    queryKey: ["timesheet-dashboard", userEmail],
    queryFn: () => getTimesheetDashboard(userEmail),
  });
  const sheets = useQuery({
    queryKey: ["timesheets", userEmail],
    queryFn: () => listTimesheets(userEmail),
  });
  const selected = useQuery({
    queryKey: ["timesheet", selectedId, userEmail],
    queryFn: () => getTimesheet(selectedId!, userEmail),
    enabled: Boolean(selectedId),
  });
  const policies = useQuery({
    queryKey: ["timesheet-policies", userEmail],
    queryFn: () => listTimesheetPolicies(userEmail),
  });
  const setups = useQuery({
    queryKey: ["timesheet-setups", userEmail],
    queryFn: () => listTimesheetSetups(userEmail),
  });
  const assignments = useQuery({
    queryKey: ["timesheet-assignments", userEmail],
    queryFn: () => listTimesheetAssignments(userEmail),
    enabled: isAdmin,
  });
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
    queryKey: ["timesheet-notifications", userEmail],
    queryFn: () => listTimesheetNotifications(userEmail),
  });
  const refresh = (detail?: TimesheetDetail) => {
    if (detail) queryClient.setQueryData(["timesheet", detail.id, userEmail], detail);
    queryClient.invalidateQueries({ queryKey: ["timesheets"] });
    queryClient.invalidateQueries({ queryKey: ["timesheet-dashboard"] });
    queryClient.invalidateQueries({ queryKey: ["timesheet-versions"] });
    queryClient.invalidateQueries({ queryKey: ["timesheet-reviews"] });
    queryClient.invalidateQueries({ queryKey: ["timesheet-notifications"] });
  };
  const period = useMutation({
    mutationFn: ({ setupId, anchor }: { setupId: string; anchor: string }) =>
      ensureTimesheetPeriod(setupId, anchor, userEmail),
    onSuccess: (detail) => {
      setSelectedId(detail.id);
      refresh(detail);
    },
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

  return (
    <section>
      <div className="page-heading">
        <p className="eyebrow">Time operations</p>
        <h1>Timesheet workspace</h1>
        <p>Immutable submissions, exact-version review, corrections, evidence, and reminders.</p>
        {lockedToSession ? (
          <p className="session-inline">Signed in as {userEmail}</p>
        ) : (
          <>
            <label className="field">Development portal identity
              <select value={identity} onChange={(event) => {
                setIdentity(event.target.value as keyof typeof identities);
                setSelectedId(null);
              }}>
                <option value="employee">Employee</option>
                <option value="clientReviewer">Client reviewer</option>
                <option value="employerReviewer">Employer reviewer</option>
                <option value="administrator">Company administrator</option>
              </select>
            </label>
            <code>{userEmail}</code>
          </>
        )}
      </div>

      <div className="workspace-grid">
        <div className="card">
          <h2>Dashboard</h2>
          <p>{dashboard.data?.active_setups.length ?? 0} active project(s)</p>
          <p>{dashboard.data?.pending_timesheets.length ?? 0} pending timesheet(s)</p>
          <p>{dashboard.data?.review_queue.length ?? 0} review item(s)</p>
          <p>{notifications.data?.length ?? 0} notification(s)</p>
          {setups.data?.map((setup) => (
            <div className="application" key={setup.id}>
              <span>Project {setup.project_id.slice(0, 8)}</span>
              <button onClick={() => {
                const anchor = window.prompt("Period date (YYYY-MM-DD)", new Date().toISOString().slice(0, 10));
                if (anchor) period.mutate({ setupId: setup.id, anchor });
              }}>Open period</button>
            </div>
          ))}
        </div>
        <div className="card">
          <h2>Timesheets</h2>
          {sheets.data?.map((sheet) => (
            <article className="application" key={sheet.id}>
              <div>
                <span className="badge">{sheet.status}</span>
                <h3>{sheet.period_start} – {sheet.period_end}</h3>
              </div>
              <button onClick={() => setSelectedId(sheet.id)}>Open</button>
            </article>
          ))}
          {(dashboard.error || sheets.error) && (
            <p className="error">{(dashboard.error || sheets.error)?.message}</p>
          )}
        </div>
      </div>

      {selected.data && (
        <div className="card">
          <h2>{selected.data.period_start} – {selected.data.period_end}</h2>
          <Editor
            key={selected.data.version.id}
            sheet={selected.data}
            userEmail={userEmail}
            onChanged={refresh}
          />
          {["SUBMITTED", "IN_REVIEW"].includes(selected.data.status) && identity === "employee" && (
            <button className="secondary" onClick={() => withdraw.mutate()}>Withdraw into new draft</button>
          )}
          {selected.data.status === "APPROVED" && (identity === "employee" || isAdmin) && (
            <button className="secondary" onClick={() => correction.mutate()}>Create correction version</button>
          )}
          {["clientReviewer", "employerReviewer"].includes(identity) &&
            ["SUBMITTED", "IN_REVIEW"].includes(selected.data.status) && (
              <div className="review-actions">
                <label>Review comment
                  <textarea value={reviewComment} onChange={(event) => setReviewComment(event.target.value)} />
                </label>
                <div className="button-row">
                  <button onClick={() => review.mutate("APPROVE")}>Approve exact version</button>
                  <button className="secondary" disabled={reviewComment.length < 3} onClick={() => review.mutate("REJECT")}>Reject</button>
                </div>
              </div>
            )}
          <h3>Immutable version history</h3>
          <p>{versions.data?.map((item) => `v${item.version_number} ${item.state} (${item.total_minutes / 60}h)`).join(" · ")}</p>
          <h3>Review history</h3>
          <p>{reviews.data?.length ?? 0} recorded decision(s)</p>
          {(review.error || withdraw.error || correction.error) && (
            <p className="error">{(review.error || withdraw.error || correction.error)?.message}</p>
          )}
        </div>
      )}

      {isAdmin && (
        <div className="workspace-grid">
          <form className="card form-grid" onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            createTimesheetPolicy({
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
            }, userEmail).then(() => queryClient.invalidateQueries({ queryKey: ["timesheet-policies"] }));
          }}>
            <h2>Create timing policy</h2>
            <label className="field">Name<input name="name" required /></label>
            <label className="field">Cadence
              <select name="cadence"><option>WEEKLY</option><option>BIWEEKLY</option><option>MONTHLY</option></select>
            </label>
            <button>Create with 40h / 5d / 8h defaults</button>
          </form>
          <form className="card form-grid" onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            createTimesheetSetup({
              worker_project_assignment_id: data.get("assignment_id"),
              policy_id: data.get("policy_id"),
              effective_start: data.get("effective_start"),
              effective_end: data.get("effective_end") || null,
              client_reviewer_email: data.get("client_reviewer_email"),
              employer_reviewer_email: data.get("employer_reviewer_email"),
            }, userEmail).then(() => queryClient.invalidateQueries({ queryKey: ["timesheet-setups"] }));
          }}>
            <h2>Connect project assignment</h2>
            <label className="field">Employee/project assignment
              <select name="assignment_id" required>
                {assignments.data?.map((item) => <option key={item.id} value={item.id}>{item.role_title} · {item.start_date}</option>)}
              </select>
            </label>
            <label className="field">Policy
              <select name="policy_id" required>
                {policies.data?.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label className="field">Effective start<input name="effective_start" type="date" required /></label>
            <label className="field">Effective end<input name="effective_end" type="date" /></label>
            <label className="field">Client reviewer email<input name="client_reviewer_email" type="email" required /></label>
            <label className="field">Employer reviewer email<input name="employer_reviewer_email" type="email" required /></label>
            <button>Create setup</button>
          </form>
          <div className="card">
            <h2>Invitations and reminders</h2>
            {setups.data?.map((setup) => (
              <button key={setup.id} onClick={() =>
                inviteTimesheetWorker(setup.id, "Employee", userEmail).then((result) =>
                  window.alert(result.invitation_preview ?? "Invitation sent"),
                )
              }>Invite worker for project {setup.project_id.slice(0, 8)}</button>
            ))}
            <button className="secondary" onClick={() => runTimesheetReminders(userEmail)}>
              Run due/overdue reminders
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
