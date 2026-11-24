import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { inviteStaff, listStaff, resendStaffInvite } from "./api";
import { useAuth } from "./auth";

const ROLE_OPTIONS = [
  { value: "COMPANY_ADMIN", label: "Company admin" },
  { value: "OPERATIONS_MANAGER", label: "Operations manager" },
  { value: "FINANCE_MANAGER", label: "Finance manager" },
  { value: "TIMESHEET_APPROVER", label: "Timesheet approver" },
  { value: "CLIENT_REVIEWER", label: "Client reviewer" },
  { value: "COMPLIANCE_MANAGER", label: "Compliance manager" },
  { value: "WORKER", label: "Worker" },
] as const;

function formatRole(role: string): string {
  return role.replaceAll("_", " ").toLowerCase();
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
        setNotice(
          `Invite created for ${result.email}, but email delivery failed. Copy the invite link below and share it securely.`,
        );
      } else if (result.invitation_preview) {
        setNotice(`Invite created for ${result.email}. Local mail preview: ${result.invitation_preview}`);
      } else {
        setNotice(`Invite email sent to ${result.email}.`);
      }
      queryClient.invalidateQueries({ queryKey: ["staff", email, session?.tenantSlug] });
    },
  });

  const resend = useMutation({
    mutationFn: (membershipId: string) => resendStaffInvite(email, membershipId),
    onSuccess: (result) => {
      setInviteLink(result.invite_url ?? null);
      if (result.email_sent === false) {
        setNotice(
          `Invite refreshed for ${result.email}, but email delivery failed. Copy the invite link below and share it securely.`,
        );
      } else if (result.invitation_preview) {
        setNotice(`Invite resent for ${result.email}. Local mail preview: ${result.invitation_preview}`);
      } else {
        setNotice(`Invite email resent to ${result.email}.`);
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
        <p className="eyebrow">Credentials</p>
        <h1>Staff hierarchy</h1>
        <p>
          Company admins invite colleagues by role. Invitees set their own password from the email
          link, then sign in with that work email.
        </p>
      </div>

      <form className="card form-grid" onSubmit={onSubmit}>
        <h2>Invite staff member</h2>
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
          <span className="field-label">Work email</span>
          <input
            value={inviteEmail}
            onChange={(event) => setInviteEmail(event.target.value)}
            type="email"
            required
            aria-label="Staff work email"
          />
        </label>
        <label className="field">
          <span className="field-label">Role</span>
          <select
            value={role}
            onChange={(event) => setRole(event.target.value)}
            aria-label="Staff role"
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
            <span className="field-label">Invite link (share with the teammate)</span>
            <input value={inviteLink} readOnly aria-label="Invite link" onFocus={(e) => e.target.select()} />
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(inviteLink);
                  setNotice("Invite link copied to clipboard.");
                } catch {
                  setNotice("Select the invite link and copy it manually.");
                }
              }}
            >
              Copy invite link
            </button>
          </label>
        )}
        <button type="submit" disabled={invite.isPending || displayName.trim().length < 2}>
          {invite.isPending ? "Sending invite…" : "Send invite"}
        </button>
      </form>

      <div className="card" style={{ marginTop: "1.5rem" }}>
        <h2>Current memberships</h2>
        {staff.isLoading && <p className="muted">Loading staff…</p>}
        {staff.error && <p className="error">{(staff.error as Error).message}</p>}
        {staff.data && staff.data.length === 0 && <p className="muted">No memberships yet.</p>}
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
                  <td>{member.status.toLowerCase()}</td>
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
                          Resend invite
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
    </section>
  );
}
