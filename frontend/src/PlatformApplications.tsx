import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";

import {
  activateTenant,
  clearApplication,
  decideApplication,
  type CompanyApplication,
} from "./api";
import { FeatureDialog } from "./FeatureWorkspace";
import { formatTimestampDateUsa } from "./format";
import { COUNTRY_OPTIONS } from "./localeOptions";
import {
  applicationState,
  useAddressFilters,
  usePlatformApplications,
  type ApplicationState,
} from "./platformData";
import {
  EmptyState,
  LoadError,
  Loading,
  Notice,
  PageHeader,
  Panel,
  StatusBadge,
} from "./platformUi";

const TABS: Array<{ value: ApplicationState | "ALL"; label: string; empty: string }> = [
  { value: "SUBMITTED", label: "Waiting", empty: "No applications are waiting for review." },
  {
    value: "APPROVED",
    label: "Approved, not activated",
    empty: "Every approved company is activated.",
  },
  { value: "ACTIVE", label: "Active", empty: "No activated companies in the queue." },
  { value: "REJECTED", label: "Rejected", empty: "No rejected applications." },
  { value: "ALL", label: "All", empty: "No applications have been submitted." },
];

const countryName = (code: string) =>
  COUNTRY_OPTIONS.find((option) => option.value === code)?.label ?? code;

export function PlatformApplications() {
  const filters = useAddressFilters();
  const applications = usePlatformApplications();
  const picked = filters.get("status");
  const tab = TABS.find((entry) => entry.value === picked) ?? TABS[0];
  const all = applications.data ?? [];
  const inTab = (value: string) =>
    value === "ALL" ? all : all.filter((row) => applicationState(row) === value);
  const rows = inTab(tab.value);
  const query = tab === TABS[0] ? "" : `?status=${tab.value}`;

  return (
    <section className="page-stack platform-page">
      <PageHeader
        icon="/platform/applications"
        title="Company applications"
        description="Companies that applied on the website. Open one to approve or reject it."
      />
      <nav className="section-nav" aria-label="Application status">
        {TABS.map((entry) => (
          <button
            key={entry.value}
            type="button"
            className={entry === tab ? "active" : ""}
            aria-pressed={entry === tab}
            onClick={() => filters.set({ status: entry === TABS[0] ? "" : entry.value })}
          >
            {entry.label}
            {applications.isSuccess ? ` (${inTab(entry.value).length})` : ""}
          </button>
        ))}
      </nav>
      <Panel title={tab.value === "ALL" ? "All applications" : tab.label}>
        {applications.isPending && <Loading>Loading applications…</Loading>}
        {applications.error && (
          <LoadError error={applications.error} onRetry={() => void applications.refetch()} />
        )}
        {applications.isSuccess && rows.length === 0 && (
          <EmptyState>
            <p>{all.length === 0 ? TABS[4].empty : tab.empty}</p>
          </EmptyState>
        )}
        {rows.length > 0 && (
          <table className="data-table platform-table">
            <thead>
              <tr>
                <th scope="col">Company</th>
                <th scope="col">Applicant</th>
                <th scope="col">Country</th>
                <th scope="col">Submitted</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td data-label="Company">
                    <Link to={`/platform/applications/${row.id}${query}`}>{row.legal_name}</Link>
                    {row.trading_name && row.trading_name !== row.legal_name && (
                      <span className="muted">Trading as {row.trading_name}</span>
                    )}
                  </td>
                  <td data-label="Applicant">
                    {row.admin_name}
                    <span className="muted">{row.admin_email}</span>
                  </td>
                  <td data-label="Country">{countryName(row.jurisdiction)}</td>
                  <td data-label="Submitted">{formatTimestampDateUsa(row.created_at)}</td>
                  <td data-label="Status">
                    <StatusBadge status={applicationState(row)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </section>
  );
}

function Details({ title, rows }: { title: string; rows: Array<[string, ReactNode]> }) {
  return (
    <Panel title={title}>
      <dl className="platform-details">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value || "—"}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

function useRefreshApplications() {
  const queryClient = useQueryClient();
  return () => {
    for (const queryKey of [
      ["platform", "applications"],
      ["platform-tenants"],
      ["platform-credentials"],
    ]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };
}

function Decision({ application }: { application: CompanyApplication }) {
  const refresh = useRefreshApplications();
  const [reason, setReason] = useState("");
  const decision = useMutation({
    mutationFn: (action: "approve" | "reject") =>
      decideApplication(application.id, action, reason.trim()),
    onSuccess: refresh,
  });
  const activation = useMutation({
    mutationFn: (tenantId: string) => activateTenant(tenantId),
    onSuccess: refresh,
  });
  const state = activation.data ? "ACTIVE" : applicationState(application);
  const ready = reason.trim().length >= 3 && !decision.isPending;
  const failure = decision.error ?? activation.error;

  return (
    <Panel title="Decision">
      <div className="platform-panel-body">
        {state === "SUBMITTED" && (
          <>
            <label className="field">
              <span>Reason</span>
              <textarea
                value={reason}
                rows={4}
                maxLength={1000}
                aria-describedby="decision-reason-hint"
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <small id="decision-reason-hint" className="field-hint">
              Needed to approve or reject. At least 3 characters.
            </small>
            <div className="button-row">
              <button type="button" disabled={!ready} onClick={() => decision.mutate("approve")}>
                {decision.isPending && decision.variables === "approve" ? "Approving…" : "Approve"}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={!ready}
                onClick={() => decision.mutate("reject")}
              >
                {decision.isPending && decision.variables === "reject" ? "Rejecting…" : "Reject"}
              </button>
            </div>
          </>
        )}
        {state === "APPROVED" && (
          <>
            <p>Approved. Activate the company to create its workspace and invite its admin.</p>
            {application.tenant_id && (
              <div className="button-row">
                <button
                  type="button"
                  disabled={activation.isPending}
                  onClick={() => activation.mutate(application.tenant_id!)}
                >
                  {activation.isPending ? "Activating…" : "Activate and send invite"}
                </button>
              </div>
            )}
          </>
        )}
        {state === "REJECTED" && <p>Rejected. No company was created.</p>}
        {state === "ACTIVE" && (
          <>
            <p>Activated. The company can use GFT Connect.</p>
            <Link to="/platform/companies">Open Companies</Link>
          </>
        )}
        {activation.data && (
          <Notice
            notice={
              activation.data.email_sent === false
                ? {
                    tone: "error",
                    text: `The invitation email to ${application.admin_email} was not delivered${
                      activation.data.email_error ? `: ${activation.data.email_error}` : "."
                    }`,
                    link: activation.data.invite_url,
                  }
                : { tone: "success", text: `Invitation sent to ${application.admin_email}.` }
            }
          />
        )}
        {activation.data?.invitation_preview && (
          <p className="muted">Local email: {activation.data.invitation_preview}</p>
        )}
        {failure && (
          <p className="error" role="alert">
            {failure.message}
          </p>
        )}
      </div>
    </Panel>
  );
}

function ClearApplication({ application, back }: { application: CompanyApplication; back: string }) {
  const refresh = useRefreshApplications();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const clear = useMutation({
    mutationFn: () => clearApplication(application.id),
    onSuccess: () => {
      refresh();
      navigate(back, { replace: true });
    },
  });
  const state = applicationState(application);
  const name = application.trading_name || application.legal_name;
  return (
    <>
      <button type="button" className="secondary" onClick={() => setOpen(true)}>
        {state === "REJECTED"
          ? "Clear rejected"
          : state === "ACTIVE"
            ? "Clear from queue"
            : state === "APPROVED"
              ? "Clear application"
              : "Remove application"}
      </button>
      <FeatureDialog
        open={open}
        title="Clear application"
        description={`Remove “${name}” from the applications queue? Pending invites for this enrollment are revoked. The company workspace and credentials are not deleted.`}
        onClose={() => {
          if (!clear.isPending) setOpen(false);
        }}
      >
        {clear.error && (
          <p className="error" role="alert">
            {clear.error.message}
          </p>
        )}
        <div className="button-row">
          <button type="button" disabled={clear.isPending} onClick={() => clear.mutate()}>
            {clear.isPending ? "Clearing…" : "Confirm clear"}
          </button>
          <button
            type="button"
            className="ghost-ink"
            disabled={clear.isPending}
            onClick={() => setOpen(false)}
          >
            Cancel
          </button>
        </div>
      </FeatureDialog>
    </>
  );
}

export function PlatformApplication() {
  const { applicationId = "" } = useParams();
  const filters = useAddressFilters();
  const applications = usePlatformApplications();
  const status = filters.get("status");
  const back = `/platform/applications${status ? `?status=${encodeURIComponent(status)}` : ""}`;
  const application = applications.data?.find((row) => row.id === applicationId);

  return (
    <section className="page-stack platform-page">
      <nav className="platform-person-links" aria-label="Application pages">
        <Link to={back}>Back to Company applications</Link>
      </nav>
      {applications.isPending && <Loading>Loading application…</Loading>}
      {applications.error && (
        <LoadError error={applications.error} onRetry={() => void applications.refetch()} />
      )}
      {applications.isSuccess && !application && (
        <EmptyState>
          <p>This application is no longer in the queue.</p>
        </EmptyState>
      )}
      {application && (
        <>
          <PageHeader
            icon="/platform/applications"
            title={application.legal_name}
            description={`Submitted ${formatTimestampDateUsa(application.created_at)} by ${application.admin_name}`}
          >
            <StatusBadge status={applicationState(application)} />
            <ClearApplication application={application} back={back} />
          </PageHeader>
          <div className="platform-application">
            <div className="page-stack">
              <Details
                title="Company"
                rows={[
                  ["Legal name", application.legal_name],
                  ["Trading name", application.trading_name],
                  ["EIN", application.registration_number],
                  ["Jurisdiction", countryName(application.jurisdiction)],
                  [
                    "Operating countries",
                    application.operating_countries?.map(countryName).join(", "),
                  ],
                  ["Currency", application.currency],
                  ["Timezone", application.timezone],
                ]}
              />
              <Details
                title="Registered address"
                rows={[
                  ["Address", application.address_line1],
                  ["City", application.city],
                  ["State", application.region],
                  ["ZIP code", application.postal_code],
                  ["Country", application.country && countryName(application.country)],
                ]}
              />
              <Details
                title="Primary administrator"
                rows={[
                  ["Full name", application.admin_name],
                  ["Work email", application.admin_email],
                ]}
              />
            </div>
            <div className="page-stack">
              <Decision key={application.id} application={application} />
              <Details
                title="Record"
                rows={[
                  ["Submitted", formatTimestampDateUsa(application.created_at)],
                  [
                    "Reviewed",
                    application.reviewed_at && formatTimestampDateUsa(application.reviewed_at),
                  ],
                  ["Decision reason", application.decision_reason],
                  [
                    "Terms accepted",
                    application.terms_accepted_at &&
                      `${formatTimestampDateUsa(application.terms_accepted_at)} (version ${application.terms_version})`,
                  ],
                  ["Reference", application.id],
                ]}
              />
            </div>
          </div>
        </>
      )}
    </section>
  );
}
