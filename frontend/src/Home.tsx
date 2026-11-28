import { FormEvent, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "react-router";

import {
  getTimesheetDashboard,
  listInboxNotifications,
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

const REVIEW_STATUSES = new Set(["SUBMITTED", "IN_REVIEW"]);

const REFERRAL_KEY = "gftconnect.referrals";

type Referral = {
  id: string;
  candidateName: string;
  candidateEmail: string;
  roleInterest: string;
  notes: string;
  createdAt: string;
};

type HomeTask = {
  id: string;
  projectName: string;
  document: string;
  status: string;
  actionTo: string;
  actionLabel: string;
};

function loadReferrals(): Referral[] {
  try {
    const raw = localStorage.getItem(REFERRAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Referral[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveReferrals(rows: Referral[]) {
  localStorage.setItem(REFERRAL_KEY, JSON.stringify(rows));
}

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
  const location = useLocation();
  const email = session?.email ?? "";
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveFrom, setLeaveFrom] = useState("");
  const [leaveTo, setLeaveTo] = useState("");
  const [leaveReason, setLeaveReason] = useState("");
  const [leaveSent, setLeaveSent] = useState<string | null>(null);
  const [referMode, setReferMode] = useState<"closed" | "form" | "list">("closed");
  const [referrals, setReferrals] = useState<Referral[]>(() => loadReferrals());
  const [candidateName, setCandidateName] = useState("");
  const [candidateEmail, setCandidateEmail] = useState("");
  const [roleInterest, setRoleInterest] = useState("");
  const [referNotes, setReferNotes] = useState("");
  const [referSaved, setReferSaved] = useState<string | null>(null);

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

  useEffect(() => {
    if (location.hash === "#refer-a-friend") {
      document.getElementById("refer-a-friend")?.scrollIntoView({ behavior: "smooth", block: "start" });
      setReferMode((mode) => (mode === "closed" ? "list" : mode));
    }
  }, [location.hash]);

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

  const announcements = useQuery({
    queryKey: ["home-announcements", email, session?.tenantSlug],
    queryFn: () => listInboxNotifications(email, "UNREAD"),
    enabled: Boolean(email && session?.tenantSlug),
  });

  const policyDeadlineBySetup = useMemo(() => {
    const policyMap = new Map((policies.data ?? []).map((row) => [row.id, row.submission_deadline_days]));
    const out = new Map<string, number>();
    for (const setup of setups.data ?? []) {
      out.set(setup.id, policyMap.get(setup.policy_id) ?? 2);
    }
    return out;
  }, [policies.data, setups.data]);

  const sheets = useMemo(() => {
    if (allSheets.data) return allSheets.data;
    return [
      ...(dashboard.data?.pending_timesheets ?? []),
      ...(dashboard.data?.review_queue ?? []),
    ];
  }, [allSheets.data, dashboard.data]);

  const openSheets = useMemo(
    () =>
      sheets
        .filter((sheet) => OPEN_STATUSES.has(sheet.status))
        .slice()
        .sort((a, b) => a.period_start.localeCompare(b.period_start)),
    [sheets],
  );

  const tasks = useMemo(() => {
    const rows: HomeTask[] = [];
    for (const sheet of openSheets.slice(0, 8)) {
      rows.push({
        id: `ts-${sheet.id}`,
        projectName: sheet.project_name ?? sheet.department ?? "Timesheet",
        document: `Timesheet ${formatPeriod(sheet.period_start, sheet.period_end)}`,
        status: statusLabel(sheet.status),
        actionTo: `/timesheets?sheet=${sheet.id}`,
        actionLabel: "Open",
      });
    }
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
  }, [openSheets, sheets, isReviewer]);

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

  function submitReferral(event: FormEvent) {
    event.preventDefault();
    if (!candidateName.trim() || !candidateEmail.trim()) return;
    const next: Referral = {
      id: crypto.randomUUID(),
      candidateName: candidateName.trim(),
      candidateEmail: candidateEmail.trim(),
      roleInterest: roleInterest.trim() || "General",
      notes: referNotes.trim(),
      createdAt: new Date().toISOString(),
    };
    const rows = [next, ...referrals];
    setReferrals(rows);
    saveReferrals(rows);
    setCandidateName("");
    setCandidateEmail("");
    setRoleInterest("");
    setReferNotes("");
    setReferSaved(`Saved referral for ${next.candidateName}`);
    setReferMode("list");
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
          <Link to="/home">
            <span aria-hidden="true">⌂</span> Home
          </Link>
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
          <div className="refer-strip-actions">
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
            complete onboarding. Share openings with your network and track every referral here.
          </p>
          <div className="refer-strip-actions">
            <button type="button" className="staff-cta" onClick={() => setReferMode("form")}>
              Click here to Refer
            </button>
            <button type="button" className="staff-cta ghost-cta" onClick={() => setReferMode("list")}>
              View referrals ({referrals.length})
            </button>
          </div>
        </div>
        {referSaved && referMode !== "form" && (
          <p className="staff-inline-note" role="status">
            {referSaved}
          </p>
        )}
        {referMode === "form" && (
          <form className="refer-panel staff-inline-form" onSubmit={submitReferral}>
            <h3>New referral</h3>
            <div className="staff-inline-grid">
              <label>
                Candidate name
                <input
                  required
                  value={candidateName}
                  onChange={(e) => setCandidateName(e.target.value)}
                  placeholder="Full name"
                />
              </label>
              <label>
                Candidate email
                <input
                  required
                  type="email"
                  value={candidateEmail}
                  onChange={(e) => setCandidateEmail(e.target.value)}
                  placeholder="name@example.com"
                />
              </label>
            </div>
            <label>
              Role interest
              <input
                value={roleInterest}
                onChange={(e) => setRoleInterest(e.target.value)}
                placeholder="e.g. React engineer"
              />
            </label>
            <label>
              Notes
              <textarea rows={2} value={referNotes} onChange={(e) => setReferNotes(e.target.value)} />
            </label>
            <div className="refer-strip-actions">
              <button type="submit" className="staff-cta">
                Save referral
              </button>
              <button type="button" className="staff-cta ghost-cta" onClick={() => setReferMode("closed")}>
                Cancel
              </button>
            </div>
          </form>
        )}
        {referMode === "list" && (
          <div className="refer-panel">
            {referrals.length === 0 ? (
              <p className="muted">No referrals yet. Click “Click here to Refer” to add one.</p>
            ) : (
              <ul className="announce-list">
                {referrals.map((row) => (
                  <li key={row.id}>
                    <strong>
                      {row.candidateName} · {row.roleInterest}
                    </strong>
                    <span>
                      {row.candidateEmail}
                      {row.notes ? ` — ${row.notes}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="ghost-ink" onClick={() => setReferMode("closed")}>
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
            <p className="muted home-panel-pad">Loading timesheets…</p>
          )}
          {(allSheets.error || dashboard.error) && (
            <p className="error home-panel-pad">
              {(allSheets.error as Error | undefined)?.message ||
                (dashboard.error as Error | undefined)?.message}
            </p>
          )}
          {!allSheets.isLoading && !dashboard.isLoading && openSheets.length === 0 ? (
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

          <section className="home-panel announcements-panel">
            <header className="home-panel-head accent-muted">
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
