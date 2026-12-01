import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";

import {
  createTenantRole,
  inviteStaff,
  listStaff,
  listTenantRoles,
  resendStaffInvite,
  updateStaffMember,
  updateTenantRole,
  type StaffMember,
  type TenantRole,
} from "./api";
import { useAuth } from "./auth";

const BASE_ROLE_OPTIONS = [
  { value: "COMPANY_ADMIN", label: "Company Administrator" },
  { value: "OPERATIONS_MANAGER", label: "Operations Manager" },
  { value: "FINANCE_MANAGER", label: "Finance Manager" },
  { value: "TIMESHEET_APPROVER", label: "Timesheet Approver" },
  { value: "CLIENT_REVIEWER", label: "Client Reviewer" },
  { value: "COMPLIANCE_MANAGER", label: "Compliance Manager" },
  { value: "WORKER", label: "Worker" },
] as const;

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

function roleOptions(roles: TenantRole[] | undefined) {
  const active = (roles ?? []).filter((role) => role.is_active);
  if (active.length > 0) {
    return active.map((role) => ({
      value: role.code,
      label: role.is_system
        ? role.display_name
        : `${role.display_name} (${role.base_role.replace(/_/g, " ")})`,
    }));
  }
  return BASE_ROLE_OPTIONS.map((option) => ({ value: option.value, label: option.label }));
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
  const [lastInviteEmail, setLastInviteEmail] = useState<string | null>(null);
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState("WORKER");
  const [editStatus, setEditStatus] = useState("ACTIVE");
  const [editPassword, setEditPassword] = useState("");
  const [roleCode, setRoleCode] = useState("");
  const [roleName, setRoleName] = useState("");
  const [roleDescription, setRoleDescription] = useState("");
  const [roleBase, setRoleBase] = useState("OPERATIONS_MANAGER");

  const staff = useQuery({
    queryKey: ["staff", email, session?.tenantSlug],
    queryFn: () => listStaff(email),
    enabled: Boolean(email && session?.tenantSlug),
  });

  const roles = useQuery({
    queryKey: ["tenant-roles", email, session?.tenantSlug],
    queryFn: () => listTenantRoles(email),
    enabled: Boolean(email && session?.tenantSlug),
  });

  const options = roleOptions(roles.data);

  useEffect(() => {
    if (!options.some((option) => option.value === role) && options[0]) {
      setRole(options[0].value);
    }
  }, [options, role]);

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
      setLastInviteEmail(result.email);
      setInviteLink(result.invite_url ?? null);
      if (result.email_sent === false) {
        setNotice(
          `Invitation created for ${result.email}, but email was not delivered. Share the enrollment link below (copy, email, or WhatsApp).`,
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
      setLastInviteEmail(result.email);
      setInviteLink(result.invite_url ?? null);
      if (result.email_sent === false) {
        setNotice(
          `Invitation renewed for ${result.email}, but email was not delivered. Share the enrollment link below (copy, email, or WhatsApp).`,
        );
      } else {
        setNotice(`Invitation resent to ${result.email}.`);
      }
      queryClient.invalidateQueries({ queryKey: ["staff", email, session?.tenantSlug] });
    },
  });

  const update = useMutation({
    mutationFn: () =>
      updateStaffMember(email, editing!.membership_id, {
        display_name: editName,
        role: editRole,
        status: editStatus,
        password: editPassword.trim() || undefined,
      }),
    onSuccess: (result) => {
      setEditing(null);
      setEditPassword("");
      setNotice(`Updated ${result.email}.`);
      queryClient.invalidateQueries({ queryKey: ["staff", email, session?.tenantSlug] });
    },
  });

  const createRole = useMutation({
    mutationFn: () =>
      createTenantRole(email, {
        code: roleCode,
        display_name: roleName,
        description: roleDescription.trim() || undefined,
        base_role: roleBase,
      }),
    onSuccess: (result) => {
      setRoleCode("");
      setRoleName("");
      setRoleDescription("");
      setRole(result.code);
      setNotice(`Created role ${result.display_name}.`);
      queryClient.invalidateQueries({ queryKey: ["tenant-roles", email, session?.tenantSlug] });
    },
  });

  const toggleRole = useMutation({
    mutationFn: (item: TenantRole) =>
      updateTenantRole(email, item.id, { is_active: !item.is_active }),
    onSuccess: (result) => {
      setNotice(`${result.display_name} is now ${result.is_active ? "active" : "inactive"}.`);
      queryClient.invalidateQueries({ queryKey: ["tenant-roles", email, session?.tenantSlug] });
    },
  });

  function shareMailto(link: string, recipient?: string) {
    const subject = encodeURIComponent("GFT Connect enrollment");
    const body = encodeURIComponent(
      `You have been invited to GFT Connect.\n\nOpen this secure enrollment link to set your password and join:\n${link}\n`,
    );
    const to = recipient ? encodeURIComponent(recipient) : "";
    window.open(`mailto:${to}?subject=${subject}&body=${body}`, "_blank", "noopener,noreferrer");
  }

  function shareWhatsApp(link: string) {
    const text = encodeURIComponent(
      `You have been invited to GFT Connect. Open this secure enrollment link to join:\n${link}`,
    );
    window.open(`https://wa.me/?text=${text}`, "_blank", "noopener,noreferrer");
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    setInviteLink(null);
    invite.mutate();
  }

  function startEdit(member: StaffMember) {
    setEditing(member);
    setEditName(member.display_name);
    setEditRole(member.role_code || member.role);
    setEditStatus(member.status);
    setEditPassword("");
    setNotice(null);
  }

  return (
    <section className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Administration</p>
        <h1>User management</h1>
        <p>
          Create company roles, invite authorized users, and assign memberships. Custom roles inherit
          a built-in capability base so permissions stay consistent.
        </p>
      </div>

      {accessDenied ? (
        <div className="card form-section">
          <div className="form-section-heading">
            <h2>Access restricted</h2>
            <p className="muted">
              User management is available to company administrators. Sign in with a company
              administrator account, or ask your administrator to grant access.
            </p>
          </div>
        </div>
      ) : (
        <>
          <form
            className="card form-section"
            onSubmit={(event) => {
              event.preventDefault();
              setNotice(null);
              createRole.mutate();
            }}
          >
            <div className="form-section-heading">
              <h2>1. Manage roles</h2>
              <p className="muted">
                Built-in roles ship with every company. Add custom roles that map onto those
                capabilities, then assign them when inviting staff.
              </p>
            </div>
            <div className="form-grid">
              <label className="field">
                <span>Role code</span>
                <input
                  value={roleCode}
                  onChange={(event) => setRoleCode(event.target.value.toUpperCase())}
                  placeholder="SITE_LEAD"
                  required
                  minLength={2}
                />
              </label>
              <label className="field">
                <span>Display name</span>
                <input
                  value={roleName}
                  onChange={(event) => setRoleName(event.target.value)}
                  placeholder="Site Lead"
                  required
                  minLength={2}
                />
              </label>
              <label className="field">
                <span>Capability base</span>
                <select value={roleBase} onChange={(event) => setRoleBase(event.target.value)}>
                  {BASE_ROLE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field form-span">
                <span>Description (optional)</span>
                <input
                  value={roleDescription}
                  onChange={(event) => setRoleDescription(event.target.value)}
                  placeholder="Coordinates a site and reviews timesheets"
                />
              </label>
              {createRole.error && (
                <p className="error form-span" role="alert">
                  {(createRole.error as Error).message}
                </p>
              )}
              <div className="form-actions form-span">
                <button type="submit" disabled={createRole.isPending || roleCode.trim().length < 2}>
                  {createRole.isPending ? "Creating role…" : "Create role"}
                </button>
              </div>
            </div>
            {roles.data && roles.data.length > 0 && (
              <div className="table-wrap" style={{ marginTop: "1rem" }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Code</th>
                      <th scope="col">Base</th>
                      <th scope="col">Type</th>
                      <th scope="col">Status</th>
                      <th scope="col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {roles.data.map((item) => (
                      <tr key={item.id}>
                        <td>{item.display_name}</td>
                        <td>
                          <code>{item.code}</code>
                        </td>
                        <td>{item.base_role.replace(/_/g, " ")}</td>
                        <td>{item.is_system ? "Built-in" : "Custom"}</td>
                        <td>{item.is_active ? "Active" : "Inactive"}</td>
                        <td>
                          {!item.is_system && (
                            <button
                              type="button"
                              className="ghost-ink"
                              disabled={toggleRole.isPending}
                              onClick={() => toggleRole.mutate(item)}
                            >
                              {item.is_active ? "Deactivate" : "Activate"}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </form>

          <form className="card form-section" onSubmit={onSubmit}>
            <div className="form-section-heading">
              <h2>2. Invite user</h2>
              <p className="muted">
                Recipients complete enrollment through a secure link and sign in with their
                corporate email.
              </p>
            </div>
            <div className="form-grid">
              <label className="field">
                <span>Full name</span>
                <input
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  required
                  minLength={2}
                />
              </label>
              <label className="field">
                <span>Corporate email</span>
                <input
                  value={inviteEmail}
                  onChange={(event) => setInviteEmail(event.target.value)}
                  type="email"
                  required
                />
              </label>
              <label className="field">
                <span>Role</span>
                <select value={role} onChange={(event) => setRole(event.target.value)}>
                  {options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              {invite.error && (
                <p className="error form-span" role="alert">
                  {(invite.error as Error).message}
                </p>
              )}
              {notice && (
                <p className="success-note form-span" role="status">
                  {notice}
                </p>
              )}
              {inviteLink && (
                <div className="field form-span">
                  <span>Enrollment link</span>
                  <input
                    value={inviteLink}
                    readOnly
                    onFocus={(e) => e.target.select()}
                  />
                  <div className="row-actions" style={{ marginTop: "0.5rem" }}>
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
                    <button
                      type="button"
                      onClick={() => shareMailto(inviteLink, lastInviteEmail || undefined)}
                    >
                      Email link
                    </button>
                    <button type="button" onClick={() => shareWhatsApp(inviteLink)}>
                      WhatsApp
                    </button>
                  </div>
                </div>
              )}
              <div className="form-actions form-span">
                <button type="submit" disabled={invite.isPending || displayName.trim().length < 2}>
                  {invite.isPending ? "Sending invitation…" : "Send invitation"}
                </button>
              </div>
            </div>
          </form>

          <div className="card form-section">
            <div className="form-section-heading">
              <h2>3. Company directory</h2>
              <p className="muted">Active and pending memberships for this workspace.</p>
            </div>
            {staff.isLoading && <p className="muted">Loading directory…</p>}
            {staff.error && !accessDenied && (
              <p className="error">{(staff.error as Error).message}</p>
            )}
            {staff.data && staff.data.length === 0 && (
              <p className="muted">No users have been invited yet.</p>
            )}
            {staff.data && staff.data.length > 0 && (
              <div className="table-wrap">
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
                        <td>{member.role_label || member.role}</td>
                        <td>{formatStatus(member.status)}</td>
                        <td>
                          <div className="row-actions">
                            <button
                              type="button"
                              className="ghost-ink"
                              onClick={() => startEdit(member)}
                            >
                              Edit
                            </button>
                            {member.status === "INVITED" && (
                              <button
                                type="button"
                                disabled={resend.isPending}
                                onClick={() => {
                                  setNotice(null);
                                  resend.mutate(member.membership_id);
                                }}
                              >
                                Resend
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {editing && (
            <form
              className="card form-section"
              onSubmit={(event) => {
                event.preventDefault();
                update.mutate();
              }}
            >
              <div className="form-section-heading">
                <h2>4. Edit credential</h2>
                <p className="muted">{editing.email}</p>
              </div>
              <div className="form-grid">
                <label className="field">
                  <span>Full name</span>
                  <input
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    required
                  />
                </label>
                <label className="field">
                  <span>Role</span>
                  <select value={editRole} onChange={(event) => setEditRole(event.target.value)}>
                    {options.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Status</span>
                  <select
                    value={editStatus}
                    onChange={(event) => setEditStatus(event.target.value)}
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="INVITED">Invited</option>
                  </select>
                </label>
                <label className="field">
                  <span>Reset password (optional)</span>
                  <input
                    type="password"
                    minLength={8}
                    value={editPassword}
                    onChange={(event) => setEditPassword(event.target.value)}
                    placeholder="Leave blank to keep current"
                  />
                </label>
                {update.error && (
                  <p className="error form-span">{(update.error as Error).message}</p>
                )}
                <div className="button-row form-span">
                  <button type="submit" disabled={update.isPending}>
                    {update.isPending ? "Saving…" : "Save changes"}
                  </button>
                  <button type="button" className="ghost-ink" onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            </form>
          )}
        </>
      )}
    </section>
  );
}
