import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FormEvent } from "react";

import {
  createTenantRole,
  deleteTenantRole,
  inviteStaff,
  listPermissionCatalog,
  listStaff,
  listTenantRoles,
  resendStaffInvite,
  updateStaffMember,
  updateTenantRole,
  type StaffMember,
  type TenantRole,
} from "./api";
import { useAuth } from "./auth";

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
  return (roles ?? [])
    .filter((role) => role.is_active)
    .map((role) => ({
      value: role.code,
      label: role.is_elevated
        ? `${role.display_name} (elevated)`
        : `${role.display_name} (${role.permissions.length} permissions)`,
    }));
}

function groupByCategory(items: Array<{ code: string; category: string; label: string }>) {
  const groups = new Map<string, Array<{ code: string; category: string; label: string }>>();
  for (const item of items) {
    const list = groups.get(item.category) ?? [];
    list.push(item);
    groups.set(item.category, list);
  }
  return [...groups.entries()];
}

export function Staff() {
  const { session } = useAuth();
  const email = session?.email ?? "";
  const queryClient = useQueryClient();
  const [displayName, setDisplayName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [role, setRole] = useState<string>("");
  const [notice, setNotice] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [lastInviteEmail, setLastInviteEmail] = useState<string | null>(null);
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState("");
  const [editStatus, setEditStatus] = useState("ACTIVE");
  const [editPassword, setEditPassword] = useState("");
  const [roleCode, setRoleCode] = useState("");
  const [roleName, setRoleName] = useState("");
  const [roleDescription, setRoleDescription] = useState("");
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);
  const [editingRole, setEditingRole] = useState<TenantRole | null>(null);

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

  const catalog = useQuery({
    queryKey: ["permission-catalog", email, session?.tenantSlug],
    queryFn: () => listPermissionCatalog(email),
    enabled: Boolean(email && session?.tenantSlug),
  });

  const options = roleOptions(roles.data);
  const catalogGroups = useMemo(
    () => groupByCategory(catalog.data ?? []),
    [catalog.data],
  );

  useEffect(() => {
    if (!options.some((option) => option.value === role) && options[0]) {
      setRole(options[0].value);
    }
  }, [options, role]);

  const accessDenied =
    Boolean(staff.error) &&
    /admin access required|forbidden|403|users\.manage/i.test((staff.error as Error).message);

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
        permissions: selectedPermissions,
      }),
    onSuccess: (result) => {
      setRoleCode("");
      setRoleName("");
      setRoleDescription("");
      setSelectedPermissions([]);
      setRole(result.code);
      setNotice(`Created role ${result.display_name}.`);
      queryClient.invalidateQueries({ queryKey: ["tenant-roles", email, session?.tenantSlug] });
    },
  });

  const saveRole = useMutation({
    mutationFn: () =>
      updateTenantRole(email, editingRole!.id, {
        display_name: roleName,
        description: roleDescription.trim() || undefined,
        permissions: selectedPermissions,
      }),
    onSuccess: (result) => {
      setEditingRole(null);
      setRoleCode("");
      setRoleName("");
      setRoleDescription("");
      setSelectedPermissions([]);
      setNotice(`Updated role ${result.display_name}.`);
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

  const removeRole = useMutation({
    mutationFn: (item: TenantRole) => deleteTenantRole(email, item.id),
    onSuccess: () => {
      setNotice("Custom role deleted.");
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

  function startEditRole(item: TenantRole) {
    setEditingRole(item);
    setRoleCode(item.code);
    setRoleName(item.display_name);
    setRoleDescription(item.description ?? "");
    setSelectedPermissions([...item.permissions]);
    setNotice(null);
  }

  function cancelRoleEdit() {
    setEditingRole(null);
    setRoleCode("");
    setRoleName("");
    setRoleDescription("");
    setSelectedPermissions([]);
  }

  function togglePermission(code: string) {
    setSelectedPermissions((current) =>
      current.includes(code) ? current.filter((item) => item !== code) : [...current, code],
    );
  }

  function selectCategory(codes: string[], enabled: boolean) {
    setSelectedPermissions((current) => {
      if (enabled) {
        return [...new Set([...current, ...codes])];
      }
      return current.filter((code) => !codes.includes(code));
    });
  }

  return (
    <section className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Administration</p>
        <h1>User management</h1>
        <p>
          Create custom roles from granular permissions, then invite staff and assign those roles.
          Company Administrator and Operations Manager remain elevated membership types with full
          company access.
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
              if (editingRole) {
                saveRole.mutate();
              } else {
                createRole.mutate();
              }
            }}
          >
            <div className="form-section-heading">
              <h2>{editingRole ? "1. Edit custom role" : "1. Create custom role"}</h2>
              <p className="muted">
                Roles are built from scratch by selecting permissions. Built-in templates such as
                Finance Manager are not offered here.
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
                  disabled={Boolean(editingRole)}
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
              <label className="field form-span">
                <span>Description (optional)</span>
                <input
                  value={roleDescription}
                  onChange={(event) => setRoleDescription(event.target.value)}
                  placeholder="Coordinates a site and reviews timesheets"
                />
              </label>
            </div>

            <div className="form-section-heading" style={{ marginTop: "1.25rem" }}>
              <h3>Permissions</h3>
              <p className="muted">Choose the operations this role may perform.</p>
            </div>
            {catalog.isLoading && <p className="muted">Loading permission catalog…</p>}
            {catalogGroups.length > 0 && (
              <div className="permission-catalog">
                {catalogGroups.map(([category, items]) => {
                  const codes = items.map((item) => item.code);
                  const allSelected = codes.every((code) => selectedPermissions.includes(code));
                  return (
                    <div key={category} className="permission-group">
                      <div className="permission-group-heading">
                        <strong>{category}</strong>
                        <button
                          type="button"
                          className="ghost-ink"
                          onClick={() => selectCategory(codes, !allSelected)}
                        >
                          {allSelected ? "Clear" : "Select all"}
                        </button>
                      </div>
                      <div className="permission-grid">
                        {items.map((item) => (
                          <label key={item.code} className="permission-option">
                            <input
                              type="checkbox"
                              checked={selectedPermissions.includes(item.code)}
                              onChange={() => togglePermission(item.code)}
                            />
                            <span>
                              <span className="permission-label">{item.label}</span>
                              <code className="permission-code">{item.code}</code>
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {(createRole.error || saveRole.error) && (
              <p className="error form-span" role="alert">
                {((createRole.error || saveRole.error) as Error).message}
              </p>
            )}
            <div className="form-actions form-span" style={{ marginTop: "1rem" }}>
              <button
                type="submit"
                disabled={
                  createRole.isPending ||
                  saveRole.isPending ||
                  roleCode.trim().length < 2 ||
                  selectedPermissions.length === 0
                }
              >
                {editingRole
                  ? saveRole.isPending
                    ? "Saving role…"
                    : "Save role"
                  : createRole.isPending
                    ? "Creating role…"
                    : "Create role"}
              </button>
              {editingRole && (
                <button type="button" className="ghost-ink" onClick={cancelRoleEdit}>
                  Cancel edit
                </button>
              )}
            </div>

            {roles.data && roles.data.length > 0 && (
              <div className="table-wrap" style={{ marginTop: "1rem" }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Code</th>
                      <th scope="col">Permissions</th>
                      <th scope="col">Type</th>
                      <th scope="col">Assigned</th>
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
                        <td>
                          {item.is_elevated
                            ? "Full company access"
                            : `${item.permissions.length} selected`}
                        </td>
                        <td>{item.is_elevated ? "Elevated" : "Custom"}</td>
                        <td>{item.assignment_count}</td>
                        <td>{item.is_active ? "Active" : "Inactive"}</td>
                        <td>
                          {!item.is_elevated && (
                            <div className="row-actions">
                              <button
                                type="button"
                                className="ghost-ink"
                                onClick={() => startEditRole(item)}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                className="ghost-ink"
                                disabled={toggleRole.isPending}
                                onClick={() => toggleRole.mutate(item)}
                              >
                                {item.is_active ? "Deactivate" : "Activate"}
                              </button>
                              <button
                                type="button"
                                className="ghost-ink"
                                disabled={removeRole.isPending || item.assignment_count > 0}
                                title={
                                  item.assignment_count > 0
                                    ? "Reassign users before deleting"
                                    : "Delete role"
                                }
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `Delete role ${item.display_name}? This cannot be undone.`,
                                    )
                                  ) {
                                    removeRole.mutate(item);
                                  }
                                }}
                              >
                                Delete
                              </button>
                            </div>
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
                Assign an elevated membership or a custom permission role. Recipients complete
                enrollment through a secure link.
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
                <select value={role} onChange={(event) => setRole(event.target.value)} required>
                  {options.length === 0 && <option value="">No active roles</option>}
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
                <button
                  type="submit"
                  disabled={invite.isPending || displayName.trim().length < 2 || !role}
                >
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
