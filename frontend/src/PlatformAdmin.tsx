import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useLocation, useNavigate } from "react-router";

import {
  activateTenant,
  clearApplication,
  decideApplication,
  listApplications,
  listPlatformCredentials,
  listPlatformTenants,
  type CompanyApplication,
} from "./api";
import { useAuth } from "./auth";
import { FeatureDialog } from "./FeatureWorkspace";
import { PlatformCredentials } from "./PlatformCredentials";

function ApplicationCard({
  application,
  onRequestClear,
}: {
  application: CompanyApplication;
  onRequestClear: (application: CompanyApplication) => void;
}) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [invitePreview, setInvitePreview] = useState<string | null>(null);
  const [tenantStatusOverride, setTenantStatusOverride] = useState(
    application.tenant_status ?? null,
  );
  const decision = useMutation({
    mutationFn: (action: "approve" | "reject") =>
      decideApplication(application.id, action, reason),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["platform", "applications"] });
      void queryClient.invalidateQueries({ queryKey: ["platform-tenants"] });
      void queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
    },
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
      void queryClient.invalidateQueries({ queryKey: ["platform-tenants"] });
      void queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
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
  const canClear =
    application.status === "REJECTED" ||
    application.status === "APPROVED" ||
    isTenantActive ||
    application.status === "SUBMITTED";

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
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              aria-label={`Decision reason for ${application.legal_name}`}
            />
          </label>
          <div className="button-row">
            <button
              type="button"
              disabled={reason.trim().length < 3 || decision.isPending}
              onClick={() => decision.mutate("approve")}
            >
              Approve
            </button>
            <button
              type="button"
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
          type="button"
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
      {canClear && (
        <div className="button-row">
          <button
            type="button"
            className="secondary"
            onClick={() => onRequestClear(application)}
          >
            {application.status === "REJECTED"
              ? "Clear rejected"
              : isTenantActive
                ? "Clear from queue"
                : application.status === "APPROVED"
                  ? "Clear application"
                  : "Remove application"}
          </button>
        </div>
      )}
      {(decision.error || activation.error) && (
        <p className="error" role="alert">
          {(decision.error || activation.error)?.message}
        </p>
      )}
    </article>
  );
}

export function PlatformAdmin() {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const tab = location.pathname === "/platform/applications" ? "applications" : "credentials";
  const [pendingClear, setPendingClear] = useState<CompanyApplication | null>(null);
  const applications = useQuery({
    queryKey: ["platform", "applications"],
    queryFn: listApplications,
  });
  const tenants = useQuery({ queryKey: ["platform-tenants"], queryFn: listPlatformTenants });
  const credentials = useQuery({
    queryKey: ["platform-credentials"],
    queryFn: listPlatformCredentials,
  });
  const clear = useMutation({
    mutationFn: (applicationId: string) => clearApplication(applicationId),
    onSuccess: () => {
      setPendingClear(null);
      void queryClient.invalidateQueries({ queryKey: ["platform", "applications"] });
      void queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
    },
  });
  const pendingCount =
    applications.data?.filter((row) => row.status === "SUBMITTED").length ?? 0;

  const companyCount = tenants.data?.length ?? 0;
  const credentialCount = credentials.data?.length ?? 0;
  const activeCredentials =
    credentials.data?.filter((row) => row.status === "ACTIVE").length ?? 0;
  const submittedApplications =
    applications.data?.filter((row) => row.status === "SUBMITTED").length ?? 0;
  const displayName = session?.displayName ?? "there";

  return (
    <section className="page-stack platform-admin-page">
      <header className="staff-welcome">
        <h1>Welcome {displayName},</h1>
        <p>Platform overview of companies, credentials, and applications.</p>
      </header>

      <div className="role-home-metrics" aria-label="Platform overview">
        <article className="role-home-metric">
          <p className="role-home-metric-label">Companies</p>
          <p className="role-home-metric-value">{tenants.isSuccess ? companyCount : "—"}</p>
          <p className="role-home-metric-hint">Registered companies</p>
        </article>
        <article className="role-home-metric">
          <p className="role-home-metric-label">Credentials</p>
          <p className="role-home-metric-value">{credentials.isSuccess ? credentialCount : "—"}</p>
          <p className="role-home-metric-hint">
            {credentials.isSuccess ? `${activeCredentials} active` : "Loading credentials"}
          </p>
        </article>
        <article className="role-home-metric">
          <p className="role-home-metric-label">Applications</p>
          <p className="role-home-metric-value">
            {applications.isSuccess ? applications.data.length : "—"}
          </p>
          <p className="role-home-metric-hint">
            {applications.isSuccess
              ? `${submittedApplications} awaiting review`
              : "Loading applications"}
          </p>
        </article>
      </div>

      <div className="page-heading">
        <h2>User credentials</h2>
      </div>

      <nav className="section-nav" aria-label="Platform sections">
        <button
          type="button"
          className={tab === "credentials" ? "active" : ""}
          aria-pressed={tab === "credentials"}
          onClick={() => navigate("/platform/credentials")}
        >
          Credentials
        </button>
        <button
          type="button"
          className={tab === "applications" ? "active" : ""}
          aria-pressed={tab === "applications"}
          onClick={() => navigate("/platform/applications")}
        >
          Company applications
          {pendingCount > 0 ? ` (${pendingCount})` : ""}
        </button>
      </nav>

      {tab === "credentials" ? <PlatformCredentials /> : null}

      {tab === "applications" ? (
        <div className="gft-surface card form-section">
          <div className="form-section-heading">
            <h2>Company applications</h2>
            <p className="muted">
              Approve or reject enrollment, then activate the first administrator. Clear rejected,
              unused, or activated rows from this queue without deleting the company.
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
                <ApplicationCard
                  key={application.id}
                  application={application}
                  onRequestClear={setPendingClear}
                />
              ))}
            </div>
          )}
        </div>
      ) : null}

      <FeatureDialog
        open={Boolean(pendingClear)}
        title="Clear application"
        description={
          pendingClear
            ? `Remove “${pendingClear.trading_name || pendingClear.legal_name}” (${pendingClear.status}) from the applications queue? Pending invites for this enrollment are revoked. The company workspace and credentials are not deleted.`
            : undefined
        }
        onClose={() => {
          if (!clear.isPending) setPendingClear(null);
        }}
      >
        {clear.error && (
          <p className="error" role="alert">
            {clear.error.message}
          </p>
        )}
        <div className="button-row">
          <button
            type="button"
            disabled={!pendingClear || clear.isPending}
            onClick={() => {
              if (!pendingClear) return;
              clear.mutate(pendingClear.id);
            }}
          >
            {clear.isPending ? "Clearing…" : "Confirm clear"}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={clear.isPending}
            onClick={() => setPendingClear(null)}
          >
            Cancel
          </button>
        </div>
      </FeatureDialog>
    </section>
  );
}
