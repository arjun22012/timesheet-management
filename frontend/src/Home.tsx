import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import {
  fetchWorkspaceDashboard,
  getTimesheetDashboard,
  listInboxNotifications,
  listTimesheetPolicies,
  listTimesheetSetups,
  type Timesheet,
} from "./api";
import { useAuth } from "./auth";
import { navItemsForSession, type NavItem } from "./authSession";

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

function menuSummary(
  item: NavItem,
  dashboard: {
    pending_timesheets?: number;
    review_queue?: number;
    unread_notifications?: number;
    documents_expiring_30?: number;
    invoice_aging?: Array<{ outstanding_minor: number }>;
  } | undefined,
): string {
  if (!dashboard) {
    return `Open ${item.label}`;
  }
  switch (item.to) {
    case "/timesheets": {
      const pending = dashboard.pending_timesheets ?? 0;
      const review = dashboard.review_queue ?? 0;
      if (pending === 0 && review === 0) return "No open timesheets";
      if (review > 0) return `${pending} open, ${review} awaiting review`;
      return `${pending} open timesheet${pending === 1 ? "" : "s"}`;
    }
    case "/notifications": {
      const unread = dashboard.unread_notifications ?? 0;
      return unread === 0 ? "No unread alerts" : `${unread} unread alert${unread === 1 ? "" : "s"}`;
    }
    case "/documents": {
      const expiring = dashboard.documents_expiring_30 ?? 0;
      return expiring === 0
        ? "No documents expiring in 30 days"
        : `${expiring} document${expiring === 1 ? "" : "s"} expiring in 30 days`;
    }
    case "/accounts": {
      const outstanding = (dashboard.invoice_aging ?? []).reduce(
        (sum, bucket) => sum + (bucket.outstanding_minor ?? 0),
        0,
      );
      return outstanding === 0 ? "No outstanding invoices" : "Open invoices and payments";
    }
    default:
      return `Open ${item.label}`;
  }
}

export function Home() {
  const { session } = useAuth();
  const email = session?.email ?? "";

  const today = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  const menus = useMemo(
    () => navItemsForSession(session).filter((item) => item.to !== "/home"),
    [session],
  );
  const menuPaths = useMemo(() => new Set(menus.map((item) => item.to)), [menus]);
  const hasTimesheets = menuPaths.has("/timesheets");
  const hasAlerts = menuPaths.has("/notifications");

  const role = (session?.membershipRole ?? "").toUpperCase();
  const isReviewer =
    role === "CLIENT_REVIEWER" ||
    role === "TIMESHEET_APPROVER" ||
    role === "COMPANY_ADMIN" ||
    role === "OPERATIONS_MANAGER";

  const homeReady = Boolean(email && session?.tenantSlug);
  const workspace = useQuery({
    queryKey: ["workspace-dashboard", email, session?.tenantSlug],
    queryFn: () => fetchWorkspaceDashboard(email),
    enabled: homeReady,
  });
  const dashboard = useQuery({
    queryKey: ["timesheet-dashboard", email, session?.tenantSlug],
    queryFn: () => getTimesheetDashboard(email),
    enabled: homeReady && hasTimesheets,
  });

  const setups = useQuery({
    queryKey: ["timesheet-setups", email, session?.tenantSlug],
    queryFn: () => listTimesheetSetups(email),
    enabled: homeReady && hasTimesheets && dashboard.isSuccess,
  });

  const policies = useQuery({
    queryKey: ["timesheet-policies", email, session?.tenantSlug],
    queryFn: () => listTimesheetPolicies(email),
    enabled: homeReady && hasTimesheets && dashboard.isSuccess,
  });

  const announcements = useQuery({
    queryKey: ["home-announcements", email, session?.tenantSlug],
    queryFn: () => listInboxNotifications(email, "UNREAD"),
    enabled: homeReady && hasAlerts,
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

  return (
    <section className="staff-home">
      <div className="staff-home-toolbar">
        <nav className="staff-breadcrumb" aria-label="Breadcrumb">
          <Link to="/home">Home</Link>
        </nav>
      </div>

      <header className="staff-welcome">
        <h1>Welcome {displayName},</h1>
      </header>

      <nav className="role-home-grid" aria-label="Home menus">
        {menus.map((item) => (
          <Link key={item.to} className="role-home-card" to={item.to}>
            <strong>{item.group ? `${item.group}: ${item.label}` : item.label}</strong>
            <span>{menuSummary(item, workspace.data)}</span>
          </Link>
        ))}
      </nav>

      {(hasTimesheets || hasAlerts) && (
        <div className="staff-home-grid">
          {hasTimesheets && (
            <section className="gft-surface home-panel timesheet-panel">
              <header className="home-panel-head">
                <h2>Timesheet</h2>
              </header>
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
                <Link className="view-all" to="/timesheets">
                  View All
                </Link>
              </div>
            </section>
          )}

          <div className="staff-home-side">
            {hasTimesheets && (
              <section className="gft-surface home-panel tasks-panel">
                <header className="home-panel-head">
                  <h2>Tasks</h2>
                </header>
                {tasks.length === 0 ? (
                  <EmptyIllustration label="No tasks." />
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
            )}

            {hasAlerts && (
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
                    <p className="announce-empty">No announcements.</p>
                  )
                )}
              </section>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
