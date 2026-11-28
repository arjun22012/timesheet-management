import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import {
  getTimesheetDashboard,
  listClients,
  listInboxNotifications,
  listProjects,
  listTimesheetPolicies,
  listTimesheetSetups,
  listTimesheets,
  type Timesheet,
} from "./api";
import { useAuth } from "./auth";

const OPEN_STATUSES = new Set([
  "DRAFT",
  "PENDING_SUBMISSION",
  "REJECTED",
  "REVISION_REQUESTED",
]);

function formatPeriod(start: string, end: string): string {
  const fmt = (iso: string) => {
    const [y, m, d] = iso.split("-");
    return `${m}/${d}/${y?.slice(2) ?? ""}`;
  };
  return `${fmt(start)} - ${fmt(end)}`;
}

function statusLabel(status: string): string {
  switch (status) {
    case "DRAFT":
    case "PENDING_SUBMISSION":
      return "Not Submitted";
    case "REJECTED":
      return "Rejected";
    case "REVISION_REQUESTED":
      return "Revision Requested";
    default:
      return status.replaceAll("_", " ");
  }
}

function dueDaysFor(sheet: Timesheet, deadlineDays: number, today: Date): number {
  const end = new Date(`${sheet.period_end}T00:00:00`);
  end.setDate(end.getDate() + deadlineDays);
  const ms = today.getTime() - end.getTime();
  return Math.max(0, Math.floor(ms / 86_400_000));
}

function EmptyIllustration({ label }: { label: string }) {
  return (
    <div className="home-empty" role="status">
      <svg viewBox="0 0 120 80" aria-hidden="true" className="home-empty-art">
        <ellipse cx="60" cy="58" rx="34" ry="10" fill="#e4eef2" />
        <path
          d="M38 48c0-12 10-22 22-22s22 10 22 22v2H38v-2z"
          fill="#d5e4ea"
          stroke="#9aadb8"
          strokeWidth="1.5"
        />
        <circle cx="78" cy="34" r="12" fill="#f7fafb" stroke="#1f7a63" strokeWidth="1.8" />
        <path d="M86 42l8 8" stroke="#1f7a63" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
      <p>{label}</p>
    </div>
  );
}

export function Home() {
  const { session } = useAuth();
  const email = session?.email ?? "";
  const [leaveNote, setLeaveNote] = useState(false);
  const [referOpen, setReferOpen] = useState(false);
  const today = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  const canCatalog = ["COMPANY_ADMIN", "OPERATIONS_MANAGER", "COMPLIANCE_MANAGER"].includes(
    session?.membershipRole ?? "",
  );

  const dashboard = useQuery({
    queryKey: ["timesheet-dashboard-home", email, session?.tenantSlug],
    queryFn: () => getTimesheetDashboard(email),
    enabled: Boolean(email && session?.tenantSlug),
  });

  const allSheets = useQuery({
    queryKey: ["home-timesheets", email, session?.tenantSlug],
    queryFn: () => listTimesheets(email),
    enabled: Boolean(email && session?.tenantSlug),
  });

  const setups = useQuery({
    queryKey: ["home-setups", email, session?.tenantSlug],
    queryFn: () => listTimesheetSetups(email),
    enabled: Boolean(email && session?.tenantSlug),
  });

  const policies = useQuery({
    queryKey: ["home-policies", email, session?.tenantSlug],
    queryFn: () => listTimesheetPolicies(email),
    enabled: Boolean(email && session?.tenantSlug),
  });

  const projects = useQuery({
    queryKey: ["home-projects", session?.tenantSlug],
    queryFn: listProjects,
    enabled: Boolean(session?.tenantSlug && canCatalog),
    retry: false,
  });

  const clients = useQuery({
    queryKey: ["home-clients", session?.tenantSlug],
    queryFn: listClients,
    enabled: Boolean(session?.tenantSlug && canCatalog),
    retry: false,
  });

  const announcements = useQuery({
    queryKey: ["home-announcements", email, session?.tenantSlug],
    queryFn: () => listInboxNotifications(email, "UNREAD"),
    enabled: Boolean(email && session?.tenantSlug),
  });

  const setupById = useMemo(() => new Map((setups.data ?? []).map((row) => [row.id, row])), [setups.data]);
  const projectById = useMemo(
    () => new Map((projects.data ?? []).map((row) => [row.id, row])),
    [projects.data],
  );
  const clientById = useMemo(
    () => new Map((clients.data ?? []).map((row) => [row.id, row])),
    [clients.data],
  );

  const policyDeadlineBySetup = useMemo(() => {
    const policyMap = new Map((policies.data ?? []).map((row) => [row.id, row.submission_deadline_days]));
    const out = new Map<string, number>();
    for (const setup of setups.data ?? []) {
      out.set(setup.id, policyMap.get(setup.policy_id) ?? 2);
    }
    return out;
  }, [policies.data, setups.data]);

  const openSheets = useMemo(() => {
    const source =
      allSheets.data ??
      [
        ...(dashboard.data?.pending_timesheets ?? []),
        ...(dashboard.data?.review_queue ?? []),
      ];
    return source
      .filter((sheet) => OPEN_STATUSES.has(sheet.status))
      .slice()
      .sort((a, b) => a.period_start.localeCompare(b.period_start));
  }, [allSheets.data, dashboard.data]);

  const displayName = session?.displayName ?? "there";

  return (
    <section className="staff-home">
      <div className="staff-home-toolbar">
        <nav className="staff-breadcrumb" aria-label="Breadcrumb">
          <Link to="/home">
            <span aria-hidden="true">⌂</span> Home
          </Link>
        </nav>
        <button type="button" className="staff-cta" onClick={() => setLeaveNote((v) => !v)}>
          Vacation Request
        </button>
      </div>

      {leaveNote && (
        <p className="staff-inline-note" role="status">
          Leave requests are coordinated with your manager. Use Timesheets for hours and Alerts for
          follow-ups — a dedicated vacation workflow is next.
        </p>
      )}

      <header className="staff-welcome">
        <h1>Welcome {displayName},</h1>
        <p>
          GFT Connect is your workforce hub for timesheets, documents, referrals, and day-to-day
          operations. Open items below need your attention — start with any overdue timesheet
          period.
        </p>
      </header>

      <section id="refer-a-friend" className="refer-strip">
        <div className="refer-strip-tab">Refer a Friend and Earn</div>
        <div className="refer-strip-body">
          <p>
            Know someone who would thrive at GFT? Refer a friend and earn a bonus when they join and
            complete onboarding. Share openings with your network and track every referral in one
            place.
          </p>
          <div className="refer-strip-actions">
            <button type="button" className="staff-cta" onClick={() => setReferOpen(true)}>
              Click here to Refer
            </button>
            <button type="button" className="staff-cta ghost-cta" onClick={() => setReferOpen(true)}>
              View referrals
            </button>
          </div>
        </div>
        {referOpen && (
          <div className="refer-panel" role="dialog" aria-label="Referral program">
            <p>
              Referral capture is available as a pilot UI. Email{" "}
              <a href="mailto:talent@gftconnect.com">talent@gftconnect.com</a> with your candidate’s
              name and role interest — your submissions will appear here once the referral API is
              enabled.
            </p>
            <button type="button" className="ghost-ink" onClick={() => setReferOpen(false)}>
              Close
            </button>
          </div>
        )}
      </section>

      <div className="staff-home-grid">
        <section className="home-panel timesheet-panel">
          <header className="home-panel-head accent-green">
            <span className="home-panel-icon" aria-hidden="true">
              ⏱
            </span>
            <h2>Timesheet</h2>
          </header>
          <p className="home-panel-lead">
            This section lists open and rejected timesheets that still need to be submitted. Click a
            time period to open the sheet and complete it.
          </p>
          {(allSheets.isLoading || dashboard.isLoading) && (
            <p className="muted">Loading timesheets…</p>
          )}
          {(allSheets.error || dashboard.error) && (
            <p className="error">
              {(allSheets.error as Error | undefined)?.message ||
                (dashboard.error as Error | undefined)?.message}
            </p>
          )}
          {!allSheets.isLoading && !dashboard.isLoading && openSheets.length === 0 ? (
            <EmptyIllustration label="No open or rejected timesheets." />
          ) : (
            <div className="home-table-wrap">
              <table className="home-table">
                <thead>
                  <tr>
                    <th>Client</th>
                    <th>Project</th>
                    <th>Timesheet Period</th>
                    <th>Status</th>
                    <th>Due Days</th>
                  </tr>
                </thead>
                <tbody>
                  {openSheets.map((sheet) => {
                    const setup = setupById.get(sheet.setup_id);
                    const project = setup ? projectById.get(setup.project_id) : undefined;
                    const client = setup ? clientById.get(setup.client_id) : undefined;
                    const deadline = policyDeadlineBySetup.get(sheet.setup_id) ?? 2;
                    const due = dueDaysFor(sheet, deadline, today);
                    return (
                      <tr key={sheet.id}>
                        <td>{client?.display_name ?? client?.legal_name ?? "—"}</td>
                        <td>{project?.name ?? project?.code ?? "—"}</td>
                        <td>
                          <Link className="period-link" to={`/timesheets?sheet=${sheet.id}`}>
                            {formatPeriod(sheet.period_start, sheet.period_end)}
                          </Link>
                        </td>
                        <td>{statusLabel(sheet.status)}</td>
                        <td>
                          <span className={`due-pill${due > 0 ? " overdue" : ""}`}>
                            Due Days ({due})
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="home-panel-foot">
            <Link className="view-all" to="/timesheets">
              View All
            </Link>
          </div>
        </section>

        <div className="staff-home-side">
          <section className="home-panel tasks-panel">
            <header className="home-panel-head accent-green">
              <span className="home-panel-icon" aria-hidden="true">
                ☰
              </span>
              <h2>Tasks</h2>
            </header>
            <div className="home-table-wrap">
              <table className="home-table">
                <thead>
                  <tr>
                    <th>ProjectName</th>
                    <th>Document</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
              </table>
            </div>
            <EmptyIllustration label="No Data to display." />
          </section>

          <section className="home-panel announcements-panel">
            <header className="home-panel-head accent-muted">
              <h2>Announcements</h2>
            </header>
            {announcements.isLoading && <p className="muted">Loading announcements…</p>}
            {announcements.data && announcements.data.length > 0 ? (
              <ul className="announce-list">
                {announcements.data.slice(0, 5).map((item) => (
                  <li key={item.id}>
                    <Link to="/notifications">
                      <strong>{item.title}</strong>
                      <span>{item.body}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="announce-empty">No Announcements to Display.</p>
            )}
          </section>
        </div>
      </div>
    </section>
  );
}
