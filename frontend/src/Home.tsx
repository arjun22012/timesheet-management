import { FormEvent, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import {
  getTimesheetDashboard,
  listInboxNotifications,
  listTimesheetPolicies,
  listTimesheetSetups,
  type Timesheet,
} from "./api";
import { useAuth } from "./auth";

const OPEN_STATUSES = new Set([
  "DRAFT",
  "PENDING_SUBMISSION",
  "REJECTED",
  "REVISION_REQUESTED",
]);

const REVIEW_STATUSES = new Set(["SUBMITTED", "IN_REVIEW"]);

type HomeTask = {
  id: string;
  projectName: string;
  document: string;
  status: string;
  actionTo: string;
  actionLabel: string;
};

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
        <circle cx="78" cy="34" r="12" fill="#f7fafb" stroke="#2563a8" strokeWidth="1.8" />
        <path d="M86 42l8 8" stroke="#2563a8" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
      <p>{label}</p>
    </div>
  );
}

export function Home() {
  const { session } = useAuth();
  const email = session?.email ?? "";
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveFrom, setLeaveFrom] = useState("");
  const [leaveTo, setLeaveTo] = useState("");
  const [leaveReason, setLeaveReason] = useState("");
  const [leaveSent, setLeaveSent] = useState<string | null>(null);

  const today = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  const role = (session?.membershipRole ?? "").toUpperCase();
  const isReviewer =
    role === "CLIENT_REVIEWER" ||
    role === "TIMESHEET_APPROVER" ||
    role === "COMPANY_ADMIN" ||
    role === "OPERATIONS_MANAGER";

  // PERF-04: dashboard + announcements first; defer setup/policy enrichment until dashboard settles.
  const homeReady = Boolean(email && session?.tenantSlug);
  // Share cache keys with Timesheets hub (P1-2).
  const dashboard = useQuery({
    queryKey: ["timesheet-dashboard", email, session?.tenantSlug],
    queryFn: () => getTimesheetDashboard(email),
    enabled: homeReady,
  });

  const setups = useQuery({
    queryKey: ["timesheet-setups", email, session?.tenantSlug],
    queryFn: () => listTimesheetSetups(email),
    enabled: homeReady && dashboard.isSuccess,
  });

  const policies = useQuery({
    queryKey: ["timesheet-policies", email, session?.tenantSlug],
    queryFn: () => listTimesheetPolicies(email),
    enabled: homeReady && dashboard.isSuccess,
  });

  const announcements = useQuery({
    queryKey: ["home-announcements", email, session?.tenantSlug],
    queryFn: () => listInboxNotifications(email, "UNREAD"),
    enabled: homeReady,
  });

  const policyDeadlineBySetup = useMemo(() => {
    const policyMap = new Map((policies.data ?? []).map((row) => [row.id, row.submission_deadline_days]));
    const out = new Map<string, number>();
    for (const setup of setups.data ?? []) {
      out.set(setup.id, policyMap.get(setup.policy_id) ?? 2);
    }
    return out;
  }, [policies.data, setups.data]);

  const sheets = useMemo(
    () => [
      ...(dashboard.data?.pending_timesheets ?? []),
      ...(dashboard.data?.review_queue ?? []),
    ],
    [dashboard.data],
  );

  const openSheets = useMemo(
    () =>
      sheets
        .filter((sheet) => OPEN_STATUSES.has(sheet.status))
        .slice()
        .sort((a, b) => a.period_start.localeCompare(b.period_start)),
    [sheets],
  );

  // Tasks mirror Vultus empty-state parity until a real tasks API exists.
  // Reviewers still see review-queue items as actionable tasks.
  const tasks = useMemo(() => {
    const rows: HomeTask[] = [];
    if (isReviewer) {
      for (const sheet of sheets.filter((row) => REVIEW_STATUSES.has(row.status)).slice(0, 5)) {
        rows.push({
          id: `rv-${sheet.id}`,
          projectName: sheet.project_name ?? sheet.department ?? "Review",
          document: `Review ${formatPeriod(sheet.period_start, sheet.period_end)}`,
          status: "Awaiting review",
          actionTo: `/timesheets?sheet=${sheet.id}`,
          actionLabel: "Review",
        });
      }
    }
    return rows;
  }, [sheets, isReviewer]);

  const displayName = session?.displayName ?? "there";

  if (!session?.tenantSlug) {
    return (
      <section className="staff-home">
        <header className="staff-welcome">
          <h1>Welcome {displayName},</h1>
          <p>Select a company from the top bar to open your workforce home.</p>
        </header>
        <Link className="staff-cta" to="/platform">
          Open platform console
        </Link>
      </section>
    );
  }

  function submitLeave(event: FormEvent) {
    event.preventDefault();
    if (!leaveFrom || !leaveTo) return;
    const subject = encodeURIComponent(`Vacation request · ${displayName}`);
    const body = encodeURIComponent(
      [
        `Employee: ${displayName} <${email}>`,
        `From: ${leaveFrom}`,
        `To: ${leaveTo}`,
        `Reason: ${leaveReason.trim() || "(none)"}`,
        "",
        "Sent from GFT Connect home.",
      ].join("\n"),
    );
    window.location.href = `mailto:hr@gftconnect.com?subject=${subject}&body=${body}`;
    setLeaveSent(`Drafted leave request ${leaveFrom} → ${leaveTo}`);
    setLeaveOpen(false);
  }

  return (
    <section className="staff-home">
      <div className="staff-home-toolbar">
        <nav className="staff-breadcrumb" aria-label="Breadcrumb">
          <Link to="/home">Home</Link>
        </nav>
        <button type="button" className="staff-cta" onClick={() => setLeaveOpen((v) => !v)}>
          Vacation Request
        </button>
      </div>

      {leaveSent && (
        <p className="staff-inline-note" role="status">
          {leaveSent}
        </p>
      )}

      {leaveOpen && (
        <form className="staff-inline-form" onSubmit={submitLeave}>
          <h3>Vacation request</h3>
          <div className="staff-inline-grid">
            <label>
              From
              <input type="date" required value={leaveFrom} onChange={(e) => setLeaveFrom(e.target.value)} />
            </label>
            <label>
              To
              <input type="date" required value={leaveTo} onChange={(e) => setLeaveTo(e.target.value)} />
            </label>
          </div>
          <label>
            Reason
            <textarea
              rows={2}
              value={leaveReason}
              onChange={(e) => setLeaveReason(e.target.value)}
              placeholder="Optional notes for your manager"
            />
          </label>
          <div className="staff-inline-actions">
            <button type="submit" className="staff-cta">
              Email request
            </button>
            <button type="button" className="staff-cta ghost-cta" onClick={() => setLeaveOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      <header className="staff-welcome">
        <h1>Welcome {displayName},</h1>
        <p>
          GFT Connect is your workforce hub for timesheets, documents, and day-to-day operations.
          Open items below need your attention — start with any overdue timesheet period.
        </p>
      </header>

      <section className="refer-strip" aria-label="Refer a friend">
        <div className="refer-strip-tab">Refer a Friend and Earn</div>
        <div className="refer-strip-body">
          <p>
            Know someone who would be a great fit? Share their details with your company team.
            Referral tracking opens here when your company enables the program.
          </p>
          <div className="refer-strip-actions">
            <a className="staff-cta" href={`mailto:hr@gftconnect.com?subject=${encodeURIComponent(`Referral from ${displayName}`)}`}>
              Click here to Refer
            </a>
            <Link className="staff-cta ghost-cta" to="/notifications">
              View referrals
            </Link>
          </div>
        </div>
      </section>

      <div className="staff-home-grid">
        <section className="gft-surface home-panel timesheet-panel">
          <header className="home-panel-head">
            <h2>Timesheet</h2>
          </header>
          <p className="home-panel-lead">
            This section lists open and rejected timesheets that still need to be submitted. Click a
            time period to open the sheet and complete it.
          </p>
          {dashboard.isLoading && (
            <p className="muted home-panel-pad">Loading timesheets…</p>
          )}
          {dashboard.error && (
            <p className="error home-panel-pad">
              {(dashboard.error as Error | undefined)?.message}
            </p>
          )}
          {!dashboard.isLoading && openSheets.length === 0 ? (
            <EmptyIllustration label="No open or rejected timesheets." />
          ) : openSheets.length > 0 ? (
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
                    const deadline = policyDeadlineBySetup.get(sheet.setup_id) ?? 2;
                    const due = dueDaysFor(sheet, deadline, today);
                    return (
                      <tr key={sheet.id}>
                        <td>{sheet.client_name ?? "—"}</td>
                        <td>{sheet.project_name ?? sheet.department ?? "—"}</td>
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
          ) : null}
          <div className="home-panel-foot">
            <Link className="view-all" to="/timesheets?tab=pending">
              View All
            </Link>
          </div>
        </section>

        <div className="staff-home-side">
          <section className="gft-surface home-panel tasks-panel">
            <header className="home-panel-head">
              <h2>Tasks</h2>
            </header>
            {tasks.length === 0 ? (
              <EmptyIllustration label="No Data to display." />
            ) : (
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
                  <tbody>
                    {tasks.map((task) => (
                      <tr key={task.id}>
                        <td>{task.projectName}</td>
                        <td>{task.document}</td>
                        <td>{task.status}</td>
                        <td>
                          <Link className="period-link" to={task.actionTo}>
                            {task.actionLabel}
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="gft-surface home-panel announcements-panel">
            <header className="home-panel-head">
              <h2>Announcements</h2>
            </header>
            {announcements.isLoading && <p className="muted home-panel-pad">Loading announcements…</p>}
            {announcements.data && announcements.data.length > 0 ? (
              <ul className="announce-list">
                {announcements.data.slice(0, 5).map((item) => (
                  <li key={item.id}>
                    <Link to={item.link_path || "/notifications"}>
                      <strong>{item.title}</strong>
                      <span>{item.body}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              !announcements.isLoading && (
                <p className="announce-empty">No Announcements to Display.</p>
              )
            )}
          </section>
        </div>
      </div>
    </section>
  );
}
