import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { fetchInvoiceAging, fetchWorkspaceDashboard } from "./api";
import { useAuth } from "./auth";

function formatMoney(minor: number, currency = "GBP"): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(minor / 100);
}

export function Home() {
  const { session } = useAuth();
  const email = session?.email ?? "";
  const isFinance =
    session?.membershipRole === "COMPANY_ADMIN" || session?.membershipRole === "FINANCE_MANAGER";

  const dashboard = useQuery({
    queryKey: ["workspace-dashboard", email, session?.tenantSlug],
    queryFn: () => fetchWorkspaceDashboard(email),
    enabled: Boolean(email && session?.tenantSlug),
  });

  const aging = useQuery({
    queryKey: ["invoice-aging", email, session?.tenantSlug],
    queryFn: () => fetchInvoiceAging(email),
    enabled: Boolean(email && session?.tenantSlug && isFinance),
  });

  const data = dashboard.data;

  return (
    <section className="dashboard-page page-stack">
      <div className="page-heading">
        <p className="eyebrow">Workspace</p>
        <h1>{data?.tenant_name ?? "Operations home"}</h1>
        <p>
          Role-aware summary for {session?.displayName}
          {data ? ` · ${data.role.replaceAll("_", " ").toLowerCase()}` : ""}.
        </p>
      </div>

      {dashboard.isLoading && <p className="muted">Loading workspace metrics…</p>}
      {dashboard.error && <p className="error">{(dashboard.error as Error).message}</p>}

      {data && (
        <>
          <div className="card form-section">
            <div className="form-section-heading">
              <h2>1. Operating metrics</h2>
              <p className="muted">Current workload signals for your role.</p>
            </div>
          <div className="metric-grid">
            <article className="metric-tile">
              <p className="metric-label">Unread alerts</p>
              <p className="metric-value">{data.unread_notifications}</p>
              <Link to="/notifications">Open inbox</Link>
            </article>
            <article className="metric-tile">
              <p className="metric-label">Pending timesheets</p>
              <p className="metric-value">{data.pending_timesheets}</p>
              <Link to="/timesheets">Open timesheets</Link>
            </article>
            <article className="metric-tile">
              <p className="metric-label">Review queue</p>
              <p className="metric-value">{data.review_queue}</p>
              <Link to="/timesheets">Submitted items</Link>
            </article>
            <article className="metric-tile">
              <p className="metric-label">Active setups</p>
              <p className="metric-value">{data.active_timesheet_setups}</p>
              <span className="muted">Assignment-linked policies</span>
            </article>
            {session?.membershipRole === "COMPANY_ADMIN" && (
              <article className="metric-tile">
                <p className="metric-label">Staff credentials</p>
                <p className="metric-value">Invite</p>
                <Link to="/staff">Manage hierarchy logins</Link>
              </article>
            )}
            {["COMPANY_ADMIN", "OPERATIONS_MANAGER", "COMPLIANCE_MANAGER"].includes(
              session?.membershipRole ?? "",
            ) && (
              <>
                <article className="metric-tile">
                  <p className="metric-label">Docs expiring ≤30d</p>
                  <p className="metric-value">{data.documents_expiring_30}</p>
                  <Link to="/documents">Document vault</Link>
                </article>
                <article className="metric-tile">
                  <p className="metric-label">Docs expiring ≤90d</p>
                  <p className="metric-value">{data.documents_expiring_90}</p>
                  <Link to="/documents">Plan renewals</Link>
                </article>
              </>
            )}
          </div>
          </div>

          {isFinance && (
            <div className="card form-section aging-panel">
              <div className="panel-header">
                <div className="form-section-heading">
                  <h2>2. Accounts receivable aging</h2>
                  <p className="muted">
                    Outstanding invoices by due-date bucket
                    {aging.data
                      ? ` · total ${formatMoney(aging.data.total_outstanding_minor, aging.data.currency)}`
                      : ""}
                  </p>
                </div>
                <Link className="text-link" to="/accounts">
                  Open accounts
                </Link>
              </div>
              {aging.isLoading && <p className="muted">Calculating aging…</p>}
              {aging.error && <p className="error">{(aging.error as Error).message}</p>}
              {aging.data && (
                <div className="aging-grid">
                  {aging.data.buckets.map((bucket) => (
                    <article key={bucket.label} className="aging-bucket">
                      <p className="metric-label">{bucket.label}</p>
                      <p className="metric-value">{bucket.count}</p>
                      <p>{formatMoney(bucket.outstanding_minor, aging.data.currency)}</p>
                    </article>
                  ))}
                </div>
              )}
              {!aging.data && data.invoice_aging.length > 0 && (
                <div className="aging-grid">
                  {data.invoice_aging.map((bucket) => (
                    <article key={bucket.label} className="aging-bucket">
                      <p className="metric-label">{bucket.label}</p>
                      <p className="metric-value">{bucket.count}</p>
                      <p>{formatMoney(bucket.outstanding_minor)}</p>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="card form-section">
            <div className="form-section-heading">
              <h2>{isFinance ? "3. Quick navigation" : "2. Quick navigation"}</h2>
              <p className="muted">Jump to the next operational workspace.</p>
            </div>
            <div className="quick-link-row">
              {data.quick_links.map((link) => (
                <Link key={link.to} className="quick-link" to={link.to}>
                  {link.label}
                </Link>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
