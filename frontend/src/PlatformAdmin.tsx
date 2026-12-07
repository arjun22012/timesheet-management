import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  activateTenant,
  decideApplication,
  listApplications,
  type CompanyApplication,
} from "./api";
import { PlatformCredentials } from "./PlatformCredentials";

type PlatformTab = "credentials" | "applications";

function ApplicationCard({ application }: { application: CompanyApplication }) {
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
      {(decision.error || activation.error) && (
        <p className="error" role="alert">
          {(decision.error || activation.error)?.message}
        </p>
      )}
    </article>
  );
}

export function PlatformAdmin() {
  const [tab, setTab] = useState<PlatformTab>("credentials");
  const applications = useQuery({
    queryKey: ["platform", "applications"],
    queryFn: listApplications,
  });
  const pendingCount =
    applications.data?.filter((row) => row.status === "SUBMITTED").length ?? 0;

  return (
    <section className="page-stack platform-admin-page">
      <div className="page-heading">
        <p className="eyebrow">Platform administration</p>
        <h1>User credentials</h1>
        <p>
          Credentials-only console: manage company logins, review applications, and create
          companies. No operational menus.
        </p>
      </div>

      <nav className="section-nav" aria-label="Platform sections">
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
          {pendingCount > 0 ? ` (${pendingCount})` : ""}
        </button>
      </nav>

      {tab === "credentials" ? <PlatformCredentials /> : null}

      {tab === "applications" ? (
        <div className="card form-section">
          <div className="form-section-heading">
            <h2>Company applications</h2>
            <p className="muted">
              Approve or reject enrollment, then activate the first administrator. No tenant ops
              browsing.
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
