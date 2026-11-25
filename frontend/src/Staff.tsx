import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { inviteStaff, listStaff, resendStaffInvite } from "./api";
import { useAuth } from "./auth";

const ROLE_OPTIONS = [
  { value: "COMPANY_ADMIN", label: "Company Administrator" },
  { value: "OPERATIONS_MANAGER", label: "Operations Manager" },
  { value: "FINANCE_MANAGER", label: "Finance Manager" },
  { value: "TIMESHEET_APPROVER", label: "Timesheet Approver" },
  { value: "CLIENT_REVIEWER", label: "Client Reviewer" },
  { value: "COMPLIANCE_MANAGER", label: "Compliance Manager" },
  { value: "WORKER", label: "Worker" },
] as const;

function formatRole(role: string): string {
  return ROLE_OPTIONS.find((option) => option.value === role)?.label
    ?? role
      .split("_")
      .map((part) => part.charAt(0) + part.slice(1).toLowerCase())
      .join(" ");
}

function formatStatus(status: string): string {
  const normalized = status.toUpperCase();
  if (normalized === "ACTIVE") return "Active";
  if (normalized === "INVITED") return "Pending invitation";
  return status
    .toLowerCase()
    .split(/[_\s]+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function Staff() {
  const { session } = useAuth();
  const email = session?.email ?? "";
  const queryClient = useQueryClient();
  const [displayName, setDisplayName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [role, setRole] = useState<string>("OPERATIONS_MANAGER");
  const [notice, setNotice] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);

  const staff = useQuery({
    queryKey: ["staff", email, session?.tenantSlug],
    queryFn: () => listStaff(email),
    enabled: Boolean(email && session?.tenantSlug),
  });

  const accessDenied =
    Boolean(staff.error) &&
    /admin access required|forbidden|403/i.test((staff.error as Error).message);

  const invite = useMutation({
    mutationFn: () =>
      inviteStaff(email, {
        email: inviteEmail,
        display_name: displayName,
        role,
      }),
    onSuccess: (result) => {
      setDisplayName("");
      setInviteEmail("");
      setInviteLink(result.invite_url ?? null);
      if (result.email_sent === false) {
        const domainHint = /verify a domain|own email address|onboarding@resend\.dev/i.test(
          result.email_error ?? "",
        )
          ? " Outbound email is still in Resend sandbox mode — verify a sending domain at resend.com/domains, then set WORKFORCE_SMTP_FROM to an address on that domain."
          : "";
        setNotice(
          `Invitation created for ${result.email}, but email was not delivered.${domainHint} Share the secure enrollment link below with the recipient.`,
        );
      } else {
        setNotice(`Invitation sent to ${result.email}.`);
      }
      queryClient.invalidateQueries({ queryKey: ["staff", email, session?.tenantSlug] });
    },
  });

  const resend = useMutation({
    mutationFn: (membershipId: string) => resendStaffInvite(email, membershipId),
    onSuccess: (result) => {
      setInviteLink(result.invite_url ?? null);
      if (result.email_sent === false) {
        const domainHint = /verify a domain|own email address|onboarding@resend\.dev/i.test(
          result.email_error ?? "",
        )
          ? " Outbound email is still in Resend sandbox mode — verify a sending domain at resend.com/domains, then set WORKFORCE_SMTP_FROM to an address on that domain."
          : "";
        setNotice(
          `Invitation renewed for ${result.email}, but email was not delivered.${domainHint} Share the secure enrollment link below with the recipient.`,
        );
      } else {
        setNotice(`Invitation resent to ${result.email}.`);
      }
      queryClient.invalidateQueries({ queryKey: ["staff", email, session?.tenantSlug] });
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    setInviteLink(null);
    invite.mutate();
  }

  return (
    <section>
      <div className="page-heading">
        <p className="eyebrow">Administration</p>
        <h1>User management</h1>
        <p>
          Invite authorized users by role. Recipients complete enrollment through a secure link,
          set their password, and sign in with their corporate email address.
        </p>
      </div>

      {accessDenied ? (
        <div className="card">
          <h2>Access restricted</h2>
          <p className="muted">
            User management is available to company administrators. Sign in with a company
            administrator account, or ask your administrator to grant access.
          </p>
        </div>
      ) : (
        <>
          <form className="card form-grid" onSubmit={onSubmit}>
            <h2>Invite user</h2>
            <label className="field">
              <span className="field-label">Full name</span>
              <input
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                required
                minLength={2}
                aria-label="Full name"
              />
            </label>
            <label className="field">
              <span className="field-label">Corporate email</span>
              <input
                value={inviteEmail}
                onChange={(event) => setInviteEmail(event.target.value)}
                type="email"
                required
                aria-label="Corporate email"
              />
            </label>
            <label className="field">
              <span className="field-label">Role</span>
              <select
                value={role}
                onChange={(event) => setRole(event.target.value)}
                aria-label="Role"
              >
                {ROLE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            {invite.error && <p className="error" role="alert">{(invite.error as Error).message}</p>}
            {notice && <p className="success-note" role="status">{notice}</p>}
            {inviteLink && (
              <label className="field">
                <span className="field-label">Enrollment link</span>
                <input
                  value={inviteLink}
                  readOnly
                  aria-label="Enrollment link"
                  onFocus={(e) => e.target.select()}
                />
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(inviteLink);
                      setNotice("Enrollment link copied.");
                    } catch {
                      setNotice("Select the enrollment link and copy it manually.");
                    }
                  }}
                >
                  Copy link
                </button>
              </label>
            )}
            <button type="submit" disabled={invite.isPending || displayName.trim().length < 2}>
              {invite.isPending ? "Sending invitation…" : "Send invitation"}
            </button>
          </form>

          <div className="card" style={{ marginTop: "1.5rem" }}>
            <h2>Directory</h2>
            {staff.isLoading && <p className="muted">Loading directory…</p>}
            {staff.error && !accessDenied && (
              <p className="error">{(staff.error as Error).message}</p>
            )}
            {staff.data && staff.data.length === 0 && (
              <p className="muted">No users have been invited yet.</p>
            )}
            {staff.data && staff.data.length > 0 && (
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Email</th>
                    <th scope="col">Role</th>
                    <th scope="col">Status</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {staff.data.map((member) => (
                    <tr key={member.membership_id}>
                      <td>{member.display_name}</td>
                      <td>{member.email}</td>
                      <td>{formatRole(member.role)}</td>
                      <td>{formatStatus(member.status)}</td>
                      <td>
                        {member.status === "INVITED" ? (
                          <div className="row-actions">
                            <button
                              type="button"
                              disabled={resend.isPending}
                              onClick={() => {
                                setNotice(null);
                                resend.mutate(member.membership_id);
                              }}
                            >
                              Resend invitation
                            </button>
                          </div>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </section>
  );
}
