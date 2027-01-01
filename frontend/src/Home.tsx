import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import {
  fetchWorkspaceDashboard,
  getTimesheetDashboard,
  listInboxNotifications,
  listInvoices,
  listStaff,
  listTimesheetPolicies,
  listTimesheetSetups,
  listTimesheets,
  listWorkers,
  type Timesheet,
} from "./api";
import { useAuth } from "./auth";
import { sessionHasAnyPermission, sessionHasPermission } from "./authSession";
import { companyWorkerVisible } from "./peopleScope";

const OPEN_STATUSES = new Set([
  "DRAFT",
  "PENDING_SUBMISSION",
  "REJECTED",
  "REVISION_REQUESTED",
]);

const REJECTED_STATUSES = new Set(["REJECTED", "REVISION_REQUESTED"]);

const REVIEW_STATUSES = new Set(["SUBMITTED", "IN_REVIEW"]);

type HomeKind = "consultant" | "accountant" | "operations" | "company_admin" | "general";

type Metric = {
  label: string;
  value: string;
  hint?: string;
  href?: string;
};

function formatPeriod(start: string, end: string): string {
  const fmt = (iso: string) => {
    const [y, m, d] = iso.split("-");
    return `${m}/${d}/${y ?? ""}`;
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

function money(minor: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(minor / 100);
}

function homeKindFor(role: string, persona: string | undefined): HomeKind {
  if (role === "CON" || persona === "employee") return "consultant";
  if (role === "ACC" || persona === "accounts") return "accountant";
  if (role === "OPERATIONS_MANAGER") return "operations";
  if (role === "COMPANY_ADMIN") return "company_admin";
  return "general";
}

function overviewLead(kind: HomeKind): string {
  switch (kind) {
    case "consultant":
      return "Timesheet overview for your assigned work.";
    case "accountant":
      return "Invoice, timesheet, and alert overview.";
    case "operations":
      return "Operations progress across timesheets, workforce, and company activity.";
    case "company_admin":
      return "Company progress across timesheets, workforce, and operations.";
    default:
      return "Overview of the work you can already see.";
  }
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

function MetricGrid({ metrics }: { metrics: Metric[] }) {
  if (metrics.length === 0) return null;
  return (
    <div className="role-home-metrics" aria-label="Overview">
      {metrics.map((metric) => {
        const body = (
          <>
            <p className="role-home-metric-label">{metric.label}</p>
            <p className="role-home-metric-value">{metric.value}</p>
            {metric.hint ? <p className="role-home-metric-hint">{metric.hint}</p> : null}
          </>
        );
        return metric.href ? (
          <Link key={metric.label} className="role-home-metric" to={metric.href}>
            {body}
          </Link>
        ) : (
          <article key={metric.label} className="role-home-metric">
            {body}
          </article>
        );
      })}
    </div>
  );
}

export function Home() {
  const { session } = useAuth();
  const email = session?.email ?? "";
  const role = (session?.membershipRole ?? "").toUpperCase();
  const kind = homeKindFor(role, session?.persona);
  const displayName = session?.displayName ?? "there";

  const today = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  const canTimesheets = sessionHasAnyPermission(session, [
    "timesheets.read",
    "timesheets.fill",
    "timesheets.manage",
    "timesheets.approve",
  ]);
  const canWorkforce = sessionHasAnyPermission(session, ["workforce.read", "workforce.manage"]);
  const canAccounts = sessionHasAnyPermission(session, ["accounts.read", "accounts.manage"]);
  const canAlerts = sessionHasPermission(session, "notifications.read");
  const canDocs = sessionHasPermission(session, "documents.read");
  const canUsers = sessionHasPermission(session, "users.manage");

  const homeReady = Boolean(email && session?.tenantSlug);
  const workspace = useQuery({
    queryKey: ["workspace-dashboard", email, session?.tenantSlug],
    queryFn: () => fetchWorkspaceDashboard(email),
    enabled: homeReady,
  });
  const dashboard = useQuery({
    queryKey: ["timesheet-dashboard", email, session?.tenantSlug],
    queryFn: () => getTimesheetDashboard(email),
    enabled: homeReady && canTimesheets,
  });
  const timesheets = useQuery({
    queryKey: ["home-timesheets", email, session?.tenantSlug],
    queryFn: () => listTimesheets(email),
    enabled: homeReady && canTimesheets && kind !== "consultant",
  });
  const setups = useQuery({
    queryKey: ["timesheet-setups", email, session?.tenantSlug],
    queryFn: () => listTimesheetSetups(email),
    enabled: homeReady && canTimesheets && dashboard.isSuccess,
  });
  const policies = useQuery({
    queryKey: ["timesheet-policies", email, session?.tenantSlug],
    queryFn: () => listTimesheetPolicies(email),
    enabled: homeReady && canTimesheets && dashboard.isSuccess,
  });
  const workers = useQuery({
    queryKey: ["home-workers", email, session?.tenantSlug],
    queryFn: listWorkers,
    enabled: homeReady && canWorkforce && kind !== "consultant",
  });
  const staff = useQuery({
    queryKey: ["home-staff", email, session?.tenantSlug],
    queryFn: () => listStaff(email),
    enabled: homeReady && (canUsers || canWorkforce),
  });
  const invoices = useQuery({
    queryKey: ["home-invoices", email, session?.tenantSlug],
    queryFn: () => listInvoices(email),
    enabled: homeReady && canAccounts,
  });
  const announcements = useQuery({
    queryKey: ["home-announcements", email, session?.tenantSlug],
    queryFn: () => listInboxNotifications(email, "UNREAD"),
    enabled: homeReady && canAlerts,
  });

  const policyDeadlineBySetup = useMemo(() => {
    const policyMap = new Map((policies.data ?? []).map((row) => [row.id, row.submission_deadline_days]));
    const out = new Map<string, number>();
    for (const setup of setups.data ?? []) {
      out.set(setup.id, policyMap.get(setup.policy_id) ?? 2);
    }
    return out;
  }, [policies.data, setups.data]);

  const consultantSheets = dashboard.data?.pending_timesheets ?? [];
  const companySheets = timesheets.data ?? [];
  const reviewSheets = dashboard.data?.review_queue ?? [];

  const openSheets = useMemo(() => {
    const source = kind === "consultant" ? consultantSheets : companySheets;
    return source
      .filter((sheet) => OPEN_STATUSES.has(sheet.status))
      .slice()
      .sort((a, b) => a.period_start.localeCompare(b.period_start));
  }, [kind, consultantSheets, companySheets]);

  const rejectedSheets = useMemo(
    () =>
      (kind === "consultant" ? consultantSheets : companySheets).filter((sheet) =>
        REJECTED_STATUSES.has(sheet.status),
      ),
    [kind, consultantSheets, companySheets],
  );

  const pendingSheets = useMemo(
    () =>
      (kind === "consultant" ? consultantSheets : companySheets).filter((sheet) =>
        ["DRAFT", "PENDING_SUBMISSION"].includes(sheet.status),
      ),
    [kind, consultantSheets, companySheets],
  );

  const outstandingMinor = useMemo(() => {
    const fromAging = (workspace.data?.invoice_aging ?? []).reduce(
      (sum, bucket) => sum + (bucket.outstanding_minor ?? 0),
      0,
    );
    if (fromAging > 0) return fromAging;
    return (invoices.data ?? []).reduce((sum, invoice) => {
      if (["VOIDED", "CANCELED", "PAID"].includes(invoice.status)) return sum;
      return sum + (invoice.total_minor ?? 0);
    }, 0);
  }, [workspace.data, invoices.data]);

  const metrics = useMemo(() => {
    const rows: Metric[] = [];
    if (kind === "consultant") {
      rows.push({
        label: "Pending timesheets",
        value: String(pendingSheets.length),
        hint: pendingSheets.length === 0 ? "Nothing waiting to submit" : "Waiting for submission",
      });
      rows.push({
        label: "Rejected timesheets",
        value: String(rejectedSheets.length),
        hint: rejectedSheets.length === 0 ? "No rejected timesheets" : "Needs correction",
      });
      rows.push({
        label: "Active setups",
        value: String(dashboard.data?.active_setups.length ?? workspace.data?.active_timesheet_setups ?? 0),
        hint: "Assigned timesheet setups",
      });
      return rows;
    }

    if (canTimesheets) {
      rows.push({
        label: "Open timesheets",
        value: String(openSheets.length || workspace.data?.pending_timesheets || 0),
        hint: "Pending or rejected",
      });
      rows.push({
        label: "Awaiting review",
        value: String(reviewSheets.length || workspace.data?.review_queue || 0),
        hint: "Submitted for review",
      });
    }
    if (canWorkforce && kind !== "accountant") {
      const activeWorkers = (workers.data ?? []).filter((row) => row.status === "ACTIVE").length;
      rows.push({
        label: "Workforce",
        value: workers.isSuccess
          ? String((workers.data ?? []).filter((row) => companyWorkerVisible(row, staff.data)).length)
          : "—",
        hint: workers.isSuccess ? `${activeWorkers} active` : "Loading workforce",
      });
    }
    if (canAccounts) {
      rows.push({
        label: "Outstanding invoices",
        value: invoices.isSuccess || workspace.data ? money(outstandingMinor) : "—",
        hint: `${(invoices.data ?? []).length} invoice${(invoices.data ?? []).length === 1 ? "" : "s"}`,
      });
    }
    if (canAlerts) {
      rows.push({
        label: "Unread alerts",
        value: String(workspace.data?.unread_notifications ?? announcements.data?.length ?? 0),
        hint: "Inbox items still unread",
      });
    }
    if (canDocs && kind !== "accountant") {
      rows.push({
        label: "Documents expiring",
        value: String(workspace.data?.documents_expiring_30 ?? 0),
        hint: "Within 30 days",
        href: canWorkforce ? "/workforce" : "/profile",
      });
    }
    if (canUsers) {
      const activeUsers = (staff.data ?? []).filter((row) => row.status === "ACTIVE").length;
      rows.push({
        label: "Users",
        value: staff.isSuccess
          ? String((staff.data ?? []).filter((row) => row.status !== "DISABLED").length)
          : "—",
        hint: staff.isSuccess ? `${activeUsers} active` : "Loading users",
      });
    }
    return rows;
  }, [
    kind,
    pendingSheets.length,
    rejectedSheets.length,
    dashboard.data,
    workspace.data,
    canTimesheets,
    openSheets.length,
    reviewSheets.length,
    canWorkforce,
    workers.data,
    workers.isSuccess,
    canAccounts,
    invoices.isSuccess,
    invoices.data,
    outstandingMinor,
    canAlerts,
    announcements.data,
    canDocs,
    canUsers,
    staff.data,
    staff.isSuccess,
  ]);

  const consultantWarning = useMemo(() => {
    if (kind !== "consultant") return null;
    if (rejectedSheets.length > 0 && pendingSheets.length > 0) {
      return `${pendingSheets.length} timesheet${pendingSheets.length === 1 ? "" : "s"} still pending, and ${rejectedSheets.length} rejected. Submit or correct them to stay current.`;
    }
    if (rejectedSheets.length > 0) {
      return `${rejectedSheets.length} timesheet${rejectedSheets.length === 1 ? " was" : "s were"} rejected. Correct and resubmit ${rejectedSheets.length === 1 ? "it" : "them"}.`;
    }
    if (pendingSheets.length > 0) {
      return `${pendingSheets.length} timesheet${pendingSheets.length === 1 ? " is" : "s are"} pending submission.`;
    }
    return null;
  }, [kind, pendingSheets.length, rejectedSheets.length]);

  if (!session?.tenantSlug) {
    const student = (session?.workforceType || "").toUpperCase() === "STUDENT";
    return (
      <section className="staff-home">
        <header className="staff-welcome">
          <h1>Welcome {displayName},</h1>
          <p>
            {student
              ? "Open Timesheets to download the Excel template and upload your sheet."
              : "Select a company from the top bar to open your workforce home."}
          </p>
        </header>
        {student ? (
          <Link className="staff-cta" to="/timesheets">
            Open timesheets
          </Link>
        ) : (
          <Link className="staff-cta" to="/platform">
            Open platform console
          </Link>
        )}
      </section>
    );
  }

  const timesheetsLoading =
    (kind === "consultant" ? dashboard.isLoading : timesheets.isLoading || dashboard.isLoading);
  const timesheetError =
    (kind === "consultant" ? dashboard.error : timesheets.error || dashboard.error) as Error | undefined;

  return (
    <section className={`staff-home role-home${kind === "consultant" ? " is-single" : ""}`}>
      <div className="staff-home-toolbar">
        <nav className="staff-breadcrumb" aria-label="Breadcrumb">
          <Link to="/home">Home</Link>
        </nav>
      </div>

      <header className="staff-welcome">
        <h1>Welcome {displayName},</h1>
        <p>{overviewLead(kind)}</p>
      </header>

      {consultantWarning ? (
        <p className="role-home-warning" role="alert">
          {consultantWarning}
        </p>
      ) : null}

      <MetricGrid metrics={metrics} />

      <div className="role-home-panels">
        {canTimesheets && (
          <section className="gft-surface home-panel timesheet-panel">
            <header className="home-panel-head">
              <h2>{kind === "consultant" ? "Timesheets" : "Timesheet progress"}</h2>
            </header>
            {timesheetsLoading && <p className="muted home-panel-pad">Loading timesheets…</p>}
            {timesheetError && (
              <p className="error home-panel-pad">{timesheetError.message}</p>
            )}
            {!timesheetsLoading && openSheets.length === 0 ? (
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
                          <td>{formatPeriod(sheet.period_start, sheet.period_end)}</td>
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
          </section>
        )}

        <div className="role-home-side">
          {kind !== "consultant" && reviewSheets.length > 0 && (
            <section className="gft-surface home-panel">
              <header className="home-panel-head">
                <h2>Review queue</h2>
              </header>
              <div className="home-table-wrap">
                <table className="home-table">
                  <thead>
                    <tr>
                      <th>Project</th>
                      <th>Period</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reviewSheets.slice(0, 6).map((sheet) => (
                      <tr key={sheet.id}>
                        <td>{sheet.project_name ?? sheet.department ?? "—"}</td>
                        <td>{formatPeriod(sheet.period_start, sheet.period_end)}</td>
                        <td>Awaiting review</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {canAccounts && (kind === "accountant" || kind === "company_admin" || kind === "operations") && (
            <section className="gft-surface home-panel">
              <header className="home-panel-head">
                <h2>Invoices</h2>
              </header>
              {invoices.isLoading && <p className="muted home-panel-pad">Loading invoices…</p>}
              {invoices.data && invoices.data.length === 0 ? (
                <p className="announce-empty">No invoices yet.</p>
              ) : null}
              {invoices.data && invoices.data.length > 0 ? (
                <div className="home-table-wrap">
                  <table className="home-table">
                    <thead>
                      <tr>
                        <th>Invoice</th>
                        <th>Status</th>
                        <th>Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoices.data.slice(0, 6).map((invoice) => (
                        <tr key={invoice.id}>
                          <td>{invoice.invoice_number || "Draft"}</td>
                          <td>{invoice.status.replaceAll("_", " ")}</td>
                          <td>{money(invoice.total_minor, invoice.currency || "USD")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </section>
          )}

          {canAlerts && kind !== "consultant" && (
            <section className="gft-surface home-panel announcements-panel">
              <header className="home-panel-head">
                <h2>Alerts</h2>
              </header>
              {announcements.isLoading && <p className="muted home-panel-pad">Loading alerts…</p>}
              {announcements.data && announcements.data.length > 0 ? (
                <ul className="announce-list">
                  {announcements.data.slice(0, 5).map((item) => (
                    <li key={item.id}>
                      <strong>{item.title}</strong>
                      <span>{item.body}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                !announcements.isLoading && <p className="announce-empty">No unread alerts.</p>
              )}
            </section>
          )}
        </div>
      </div>
    </section>
  );
}
