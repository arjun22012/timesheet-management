import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import {
  activateTenant,
  decideApplication,
  listApplications,
  listPlatformCredentials,
  listPlatformTenants,
  type CompanyApplication,
} from "./api";
import { PlatformCredentials } from "./PlatformCredentials";

type PlatformTab = "dashboard" | "credentials" | "applications";

function ApplicationCard({ application }: { application: CompanyApplication }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [invitePreview, setInvitePreview] = useState<string | null>(null);
  const [tenantStatusOverride, setTenantStatusOverride] = useState(application.tenant_status ?? null);
  const decision = useMutation({
    mutationFn: (action: "approve" | "reject") =>
      decideApplication(application.id, action, reason),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["platform", "applications"] }),
  });
  const activation = useMutation({
    mutationFn: (tenantId: string) => activateTenant(tenantId),
    onSuccess: (result) => {
      setTenantStatusOverride(result.tenant.status);
      setInvitePreview(result.invitation_preview ?? null);
      queryClient.setQueryData<CompanyApplication[]>(["platform", "applications"], (prior) =>
        (prior ?? []).map((entry) =>
          entry.id === application.id
            ? { ...entry, tenant_status: result.tenant.status }
            : entry,
        ),
      );
      void queryClient.invalidateQueries({ queryKey: ["platform", "applications"] });
    },
  });

  const tenantStatus =
    tenantStatusOverride === "ACTIVE" || application.tenant_status === "ACTIVE"
      ? "ACTIVE"
      : (tenantStatusOverride ?? application.tenant_status ?? null);
  const isTenantActive = tenantStatus === "ACTIVE";
  const displayStatus = isTenantActive ? "ACTIVE" : application.status;
  const canActivate =
    application.status === "APPROVED" && Boolean(application.tenant_id) && !isTenantActive;

  return (
    <article className="application">
      <div>
        <span className={`badge ${displayStatus.toLowerCase()}`}>{displayStatus}</span>
        <h3>{application.trading_name || application.legal_name}</h3>
        <p>
          {application.legal_name} · {application.jurisdiction}
        </p>
        <p>
          {application.admin_name} · {application.admin_email}
        </p>
      </div>
      {application.status === "SUBMITTED" && (
        <div className="review-actions">
          <label>
            Decision reason
            <textarea value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <div className="button-row">
            <button
              disabled={reason.trim().length < 3 || decision.isPending}
              onClick={() => decision.mutate("approve")}
            >
              Approve
            </button>
            <button
              className="secondary"
              disabled={reason.trim().length < 3 || decision.isPending}
              onClick={() => decision.mutate("reject")}
            >
              Reject
            </button>
          </div>
        </div>
      )}
      {canActivate && (
        <button
          disabled={activation.isPending}
          onClick={() => activation.mutate(application.tenant_id!)}
        >
          {activation.isPending ? "Activating…" : "Activate and send invite"}
        </button>
      )}
      {isTenantActive && (
        <p className="success-note">
          Activated
          {invitePreview ? <> · Local email: {invitePreview}</> : null}
        </p>
      )}
      {(decision.error || activation.error) && (
        <p className="error" role="alert">
          {(decision.error || activation.error)?.message}
        </p>
      )}
    </article>
  );
}

function PlatformOverview({
  onOpenCredentials,
  onOpenApplications,
}: {
  onOpenCredentials: () => void;
  onOpenApplications: () => void;
}) {
  const credentials = useQuery({
    queryKey: ["platform-credentials"],
    queryFn: listPlatformCredentials,
  });
  const applications = useQuery({
    queryKey: ["platform", "applications"],
    queryFn: listApplications,
  });
  const tenants = useQuery({ queryKey: ["platform-tenants"], queryFn: listPlatformTenants });

  const stats = useMemo(() => {
    const rows = credentials.data ?? [];
    const apps = applications.data ?? [];
    const active = rows.filter((row) => row.status === "ACTIVE").length;
    const blocked = rows.filter((row) => row.status === "DISABLED").length;
    const pendingPassword = rows.filter((row) => !row.has_password).length;
    const submitted = apps.filter((row) => row.status === "SUBMITTED").length;
    const awaitingActivation = apps.filter(
      (row) => row.status === "APPROVED" && row.tenant_status !== "ACTIVE",
    ).length;
    return {
      credentials: rows.length,
      active,
      blocked,
      pendingPassword,
      companies: tenants.data?.length ?? 0,
      submitted,
      awaitingActivation,
      recentApps: apps.slice(0, 4),
      recentBlocked: rows.filter((row) => row.status === "DISABLED").slice(0, 4),
    };
  }, [applications.data, credentials.data, tenants.data]);

  return (
    <div className="platform-dash">
      <div className="platform-dash-metrics" aria-label="Platform overview metrics">
        <article className="platform-metric">
          <span className="platform-metric-label">Credentials</span>
          <strong>{credentials.isLoading ? "…" : stats.credentials}</strong>
          <small>
            {stats.active} active · {stats.blocked} blocked
          </small>
        </article>
        <article className="platform-metric">
          <span className="platform-metric-label">Awaiting password</span>
          <strong>{credentials.isLoading ? "…" : stats.pendingPassword}</strong>
          <small>Invite accepted or password still unset</small>
        </article>
        <article className="platform-metric">
          <span className="platform-metric-label">Application queue</span>
          <strong>{applications.isLoading ? "…" : stats.submitted}</strong>
          <small>
            {stats.awaitingActivation} approved, waiting activation · {stats.companies} companies
          </small>
        </article>
      </div>

      <div className="platform-dash-actions" aria-label="Platform quick actions">
        <button type="button" onClick={onOpenCredentials}>
          Manage credentials
        </button>
        <button type="button" className="secondary" onClick={onOpenCredentials}>
          Block / update / email
        </button>
        <button type="button" className="secondary" onClick={onOpenApplications}>
          Review company applications
        </button>
      </div>

      <div className="platform-dash-panels">
        <section className="card form-section">
          <div className="form-section-heading">
            <h2>Company applications</h2>
            <p className="muted">Approve enrollment and activate the first administrator.</p>
          </div>
          {applications.isLoading && <p className="muted">Loading applications…</p>}
          {applications.error && (
            <p className="error" role="alert">
              {applications.error.message}
            </p>
          )}
          {!applications.isLoading && stats.recentApps.length === 0 && (
            <p className="muted">No applications in the queue.</p>
          )}
          {stats.recentApps.length > 0 && (
            <ul className="platform-dash-list">
              {stats.recentApps.map((application) => (
                <li key={application.id}>
                  <div>
                    <strong>{application.trading_name || application.legal_name}</strong>
                    <span>
                      {application.admin_email} · {application.status}
                      {application.tenant_status ? ` / ${application.tenant_status}` : ""}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="ghost-ink" onClick={onOpenApplications}>
            Open full queue
          </button>
        </section>

        <section className="card form-section">
          <div className="form-section-heading">
            <h2>Credential actions</h2>
            <p className="muted">Block, activate, edit email/password for tenant logins.</p>
          </div>
          {credentials.isLoading && <p className="muted">Loading credentials…</p>}
          {credentials.error && (
            <p className="error" role="alert">
              {credentials.error.message}
            </p>
          )}
          {!credentials.isLoading && stats.recentBlocked.length === 0 && (
            <p className="muted">No blocked memberships right now.</p>
          )}
          {stats.recentBlocked.length > 0 && (
            <ul className="platform-dash-list">
              {stats.recentBlocked.map((row) => (
                <li key={row.membership_id}>
                  <div>
                    <strong>{row.display_name || row.email}</strong>
                    <span>
                      {row.email} · {row.tenant_name} · blocked
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="ghost-ink" onClick={onOpenCredentials}>
            Open credentials directory
          </button>
        </section>
      </div>
    </div>
  );
}

export function PlatformAdmin() {
  const [tab, setTab] = useState<PlatformTab>("dashboard");
  const applications = useQuery({
    queryKey: ["platform", "applications"],
    queryFn: listApplications,
    enabled: tab === "applications",
  });

  return (
    <section className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Platform administration</p>
        <h1>Platform dashboard</h1>
        <p>
          Credentials-only console: overview of logins and company enrollment. No tenant timesheets,
          workforce, or day-to-day ops.
        </p>
      </div>
      <nav className="section-nav" aria-label="Platform sections">
        <button
          type="button"
          className={tab === "dashboard" ? "active" : ""}
          aria-pressed={tab === "dashboard"}
          onClick={() => setTab("dashboard")}
        >
          Dashboard
        </button>
        <button
          type="button"
          className={tab === "credentials" ? "active" : ""}
          aria-pressed={tab === "credentials"}
          onClick={() => setTab("credentials")}
        >
          Credentials
        </button>
        <button
          type="button"
          className={tab === "applications" ? "active" : ""}
          aria-pressed={tab === "applications"}
          onClick={() => setTab("applications")}
        >
          Company applications
        </button>
      </nav>

      {tab === "dashboard" ? (
        <PlatformOverview
          onOpenCredentials={() => setTab("credentials")}
          onOpenApplications={() => setTab("applications")}
        />
      ) : null}

      {tab === "credentials" ? <PlatformCredentials /> : null}

      {tab === "applications" ? (
        <div className="card form-section">
          <div className="form-section-heading">
            <h2>Company applications</h2>
            <p className="muted">
              Approve enrollment and activate the first administrator. No tenant ops browsing.
            </p>
          </div>
          {applications.isLoading && <p className="muted">Loading applications…</p>}
          {applications.error && (
            <p className="error" role="alert">
              {applications.error.message}
            </p>
          )}
          {applications.data?.length === 0 && (
            <p className="muted">No applications have been submitted.</p>
          )}
          {Boolean(applications.data?.length) && (
            <div className="application-queue">
              {applications.data?.map((application) => (
                <ApplicationCard key={application.id} application={application} />
              ))}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
