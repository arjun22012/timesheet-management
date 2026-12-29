import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { listPlatformActivity, type PlatformActivity } from "./api";
import { useAuth } from "./auth";
import { formatTimestampUsa } from "./format";
import {
  applicationState,
  countLabel,
  isCurrentPeriod,
  needsNewInvite,
  usePlatformApplications,
  usePlatformCredentials,
  usePlatformPeople,
  usePlatformTenants,
} from "./platformData";
import { EmptyState, Loading, LoadError, PageHeader, Panel } from "./platformUi";

const ACTIVITY_LABELS: Record<string, string> = {
  "company_application.approve": "Application approved",
  "company_application.reject": "Application rejected",
  "company_application.clear": "Application cleared from the queue",
  "tenant.activate": "Company activated",
  "platform.tenant.create": "Company registered",
  "platform.tenant.update": "Company details updated",
  "platform.credential.create": "Sign-in added",
  "platform.credential.update": "Sign-in updated",
  "platform.credential.delete": "Sign-in deleted",
  "platform.credential.invite.resend": "Invitation resent",
  "platform.person.profile.update": "Person's details updated",
  "staff.create": "User added",
  "staff.invite": "User invited",
  "staff.update": "User updated",
  "staff.invite.resend": "Invitation resent",
  "invitation.accept": "Invitation accepted",
};

function Metric({
  to,
  label,
  query,
  value,
  hint,
}: {
  to: string;
  label: string;
  query: { isSuccess: boolean; isError: boolean };
  value: number;
  hint: string;
}) {
  return (
    <Link to={to} className="role-home-metric platform-metric">
      <span className="role-home-metric-label">{label}</span>
      <span className="role-home-metric-value">{query.isSuccess ? value : "—"}</span>
      <span className="role-home-metric-hint">
        {query.isSuccess ? hint : query.isError ? "Could not load" : "Loading…"}
      </span>
    </Link>
  );
}

function ActivityRow({ row }: { row: PlatformActivity }) {
  const about = [...new Set([row.subject, row.company])].filter(Boolean).join(" · ");
  return (
    <li>
      <div>
        <strong>{ACTIVITY_LABELS[row.action] ?? row.action}</strong>
        {about && <span>{about}</span>}
      </div>
      <span className="muted">
        {row.actor ? `${row.actor} · ` : ""}
        {formatTimestampUsa(row.created_at)}
      </span>
    </li>
  );
}

export function PlatformHome() {
  const { session } = useAuth();
  const tenants = usePlatformTenants();
  const credentials = usePlatformCredentials();
  const applications = usePlatformApplications();
  const people = usePlatformPeople();
  const activity = useQuery({
    queryKey: ["platform", "activity"],
    queryFn: listPlatformActivity,
    staleTime: 0,
  });

  const companies = tenants.data ?? [];
  const active = (credentials.data ?? []).filter((row) => row.status === "ACTIVE");
  const invited = (credentials.data ?? []).filter((row) => row.status === "INVITED");
  const staleInvites = invited.filter(needsNewInvite).length;
  const waiting = (applications.data ?? []).filter(
    (application) => applicationState(application) === "SUBMITTED",
  ).length;
  const listed = people.data ?? [];
  const sentThisPeriod = listed.filter((person) => person.timesheets.some(isCurrentPeriod)).length;

  return (
    <section className="page-stack platform-page">
      <PageHeader
        icon="/platform"
        title={`Welcome ${session?.displayName ?? "there"}`}
        description="What is happening across every company today."
      />
      <div className="platform-metrics" role="group" aria-label="Key numbers">
        <Metric
          to="/platform/companies"
          label="Companies"
          query={tenants}
          value={companies.length}
          hint={`${companies.filter((company) => company.status === "ACTIVE").length} active`}
        />
        <Metric
          to="/platform/credentials?status=ACTIVE"
          label="Active users"
          query={credentials}
          value={new Set(active.map((row) => row.user_id)).size}
          hint="People who can sign in"
        />
        <Metric
          to="/platform/applications"
          label="Applications waiting"
          query={applications}
          value={waiting}
          hint={waiting > 0 ? "Need a decision" : "Nothing to review"}
        />
        <Metric
          to="/platform/credentials?status=INVITED"
          label="Open invitations"
          query={credentials}
          value={invited.length}
          hint={staleInvites > 0 ? `${staleInvites} need a new link` : "Not accepted yet"}
        />
        <Metric
          to="/platform/timesheets?period=current"
          label="Timesheets this period"
          query={people}
          value={sentThisPeriod}
          hint={`Of ${countLabel(listed.length, "person", "people")}`}
        />
      </div>
      <Panel title="Recent activity">
        {activity.isPending && <Loading>Loading recent activity…</Loading>}
        {activity.error && (
          <LoadError error={activity.error} onRetry={() => void activity.refetch()} />
        )}
        {activity.data?.length === 0 && (
          <EmptyState>
            <p>No activity recorded yet.</p>
          </EmptyState>
        )}
        {Boolean(activity.data?.length) && (
          <ul className="platform-list platform-activity">
            {activity.data?.map((row) => (
              <ActivityRow key={row.id} row={row} />
            ))}
          </ul>
        )}
      </Panel>
    </section>
  );
}
