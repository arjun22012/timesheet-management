import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";

import {
  createTenantRole,
  deleteStaffMember,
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
import { FeatureConfirmDialog, FeatureDialog, FeatureHub, type FeatureTile } from "./FeatureWorkspace";
import { invitationNotice } from "./invitationNotice";
import { PASSWORD_HINT, passwordPolicyErrors } from "./passwordPolicy";
import { countLabel } from "./platformData";
import { FilterBar, FilterSelect } from "./platformUi";
import {
  matchesSharedKind,
  SHARED_KIND_OPTIONS,
  sharedKind,
  usersTableOf,
} from "./usersTables";
import { COMPANY_INVITE_TYPE_OPTIONS, showsWorkforceType } from "./workforceTypes";

type DraftColumn = {
  key: string;
  code: string;
  displayName: string;
  description: string;
  permissions: string[];
};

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

function newDraftColumn(): DraftColumn {
  return {
    key: `draft-${crypto.randomUUID()}`,
    code: "",
    displayName: "",
    description: "",
    permissions: [],
  };
}

function isCreatedRoleNotice(notice: string | null): boolean {
  return Boolean(notice && /^Created role .+/i.test(notice));
}

function UsersRowActions({
  member,
  resendPending,
  onEdit,
  onResend,
  onDelete,
}: {
  member: StaffMember;
  resendPending: boolean;
  onEdit: (member: StaffMember) => void;
  onResend: (membershipId: string) => void;
  onDelete?: (member: StaffMember) => void;
}) {
  return (
    <div className="row-actions">
      <Link
        className="ghost-ink"
        to={`/profile?membership=${encodeURIComponent(member.membership_id)}`}
      >
        Profile
      </Link>
      <button type="button" className="ghost-ink" onClick={() => onEdit(member)}>
        Edit
      </button>
      {member.status === "INVITED" && (
        <button type="button" disabled={resendPending} onClick={() => onResend(member.membership_id)}>
          Resend
        </button>
      )}
      {onDelete && (
        <button type="button" className="ghost-ink" onClick={() => onDelete(member)}>
          Delete
        </button>
      )}
    </div>
  );
}

function canDeletePerson(
  member: StaffMember,
  actorEmail: string,
  actorRole: string | null | undefined,
): boolean {
  if ((actorRole || "").toUpperCase() !== "COMPANY_ADMIN") return false;
  if (member.email.toLowerCase() === actorEmail.toLowerCase()) return false;
  if ((member.role_code || member.role || "").toUpperCase() === "COMPANY_ADMIN") return false;
  if ((member.workforce_type || "").toUpperCase() === "STUDENT") return false;
  return member.status !== "DISABLED";
}

type InviteMethod = "password" | "invite";

export function Staff() {
  const { session } = useAuth();
  const navigate = useNavigate();
  const email = session?.email ?? "";
  const queryClient = useQueryClient();
  const [displayName, setDisplayName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [role, setRole] = useState<string>("");
  const [workforceType, setWorkforceType] = useState("CLIENT");
  const [inviteMethod, setInviteMethod] = useState<InviteMethod>("invite");
  const [invitePassword, setInvitePassword] = useState("");
  const [invitePasswordErrors, setInvitePasswordErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [lastInviteEmail, setLastInviteEmail] = useState<string | null>(null);
  const [sharedKindFilter, setSharedKindFilter] = useState("");
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [activeFeature, setActiveFeature] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState("");
  const [editStatus, setEditStatus] = useState("ACTIVE");
  const [editPassword, setEditPassword] = useState("");
  const editingSelf = Boolean(
    editing && email && editing.email.toLowerCase() === email.toLowerCase(),
  );
  const [editPasswordErrors, setEditPasswordErrors] = useState<string[]>([]);
  const [permissionDrafts, setPermissionDrafts] = useState<Record<string, string[]>>({});
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});
  const [dirtyRoleIds, setDirtyRoleIds] = useState<Set<string>>(() => new Set());
  const [draftColumns, setDraftColumns] = useState<DraftColumn[]>([]);
  const [busyRoleKey, setBusyRoleKey] = useState<string | null>(null);
  const [matrixError, setMatrixError] = useState<string | null>(null);
  const [rolePendingDelete, setRolePendingDelete] = useState<{
    id: string;
    display_name: string;
  } | null>(null);
  const [personPendingDelete, setPersonPendingDelete] = useState<StaffMember | null>(null);

  const needCatalog = activeFeature === "matrix";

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
    enabled: Boolean(email && session?.tenantSlug) && needCatalog,
  });

  const options = roleOptions(roles.data);
  const usersRows = useMemo(
    () =>
      (staff.data ?? []).filter(
        (member) => member.status !== "DISABLED" && usersTableOf(member) !== null,
      ),
    [staff.data],
  );
  const hrRows = usersRows.filter((member) => usersTableOf(member) === "hr");
  const sharedRows = usersRows.filter(
    (member) => usersTableOf(member) === "shared" && matchesSharedKind(member, sharedKindFilter),
  );
  const catalogGroups = useMemo(
    () => groupByCategory(catalog.data ?? []),
    [catalog.data],
  );
  const elevatedRoles = useMemo(
    () => (roles.data ?? []).filter((item) => item.is_elevated),
    [roles.data],
  );
  const customRoles = useMemo(
    () => (roles.data ?? []).filter((item) => !item.is_elevated),
    [roles.data],
  );
  const staffTiles = useMemo(
    (): FeatureTile[] => [
      {
        id: "matrix",
        title: "Role permissions",
        description: "Roles",
      },
      {
        id: "invite",
        title: "Invite user",
        description: "Invite",
      },
      {
        id: "employee-details",
        title: "Employee details",
        description: "Directory",
      },
    ],
    [],
  );

  useEffect(() => {
    if (!options.some((option) => option.value === role) && options[0]) {
      setRole(options[0].value);
    }
  }, [options, role]);

  useEffect(() => {
    setPermissionDrafts((current) => {
      const next: Record<string, string[]> = {};
      for (const item of customRoles) {
        next[item.id] = dirtyRoleIds.has(item.id)
          ? (current[item.id] ?? [...item.permissions])
          : [...item.permissions];
      }
      return next;
    });
    setNameDrafts((current) => {
      const next: Record<string, string> = {};
      for (const item of customRoles) {
        next[item.id] = dirtyRoleIds.has(item.id)
          ? (current[item.id] ?? item.display_name)
          : item.display_name;
      }
      return next;
    });
  }, [customRoles, dirtyRoleIds]);

  const accessDenied =
    Boolean(staff.error) &&
    /admin access required|forbidden|403|users\.manage/i.test((staff.error as Error).message);

  const invite = useMutation({
    mutationFn: () =>
      inviteStaff(email, {
        email: inviteEmail,
        display_name: displayName,
        role,
        password: inviteMethod === "password" ? invitePassword : undefined,
        workforce_type: showsWorkforceType(role, roles.data ?? []) ? workforceType : "CLIENT",
      }),
    onSuccess: (result) => {
      setDisplayName("");
      setInviteEmail("");
      setWorkforceType("CLIENT");
      setInvitePassword("");
      setInvitePasswordErrors([]);
      setLastInviteEmail(result.email);
      setInviteLink(result.invite_url ?? null);
      if (inviteMethod === "password" || result.status === "ACTIVE") {
        setNotice(`Account created for ${result.email}. They can sign in with the password you set.`);
      } else {
        setNotice(invitationNotice(result));
      }
      queryClient.invalidateQueries({ queryKey: ["staff", email, session?.tenantSlug] });
    },
  });

  const resend = useMutation({
    mutationFn: (membershipId: string) => resendStaffInvite(email, membershipId),
    onSuccess: (result) => {
      setLastInviteEmail(result.email);
      setInviteLink(result.invite_url ?? null);
      setNotice(invitationNotice(result, true));
      queryClient.invalidateQueries({ queryKey: ["staff", email, session?.tenantSlug] });
    },
  });

  const update = useMutation({
    mutationFn: () =>
      updateStaffMember(email, editing!.membership_id, {
        display_name: editName,
        role: editRole,
        status: editingSelf ? "ACTIVE" : editStatus,
        password: editPassword.trim() || undefined,
      }),
    onSuccess: (result) => {
      setEditing(null);
      setEditPassword("");
      setNotice(`Updated ${result.email}.`);
      queryClient.invalidateQueries({ queryKey: ["staff", email, session?.tenantSlug] });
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

  const removePerson = useMutation({
    mutationFn: (member: StaffMember) => deleteStaffMember(email, member.membership_id),
    onSuccess: () => {
      setPersonPendingDelete(null);
      setNotice("Person deleted. They can no longer sign in to this company.");
      queryClient.invalidateQueries({ queryKey: ["staff", email, session?.tenantSlug] });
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
    if (inviteMethod === "password") {
      const errors = passwordPolicyErrors(invitePassword);
      setInvitePasswordErrors(errors);
      if (errors.length > 0) {
        return;
      }
    } else {
      setInvitePasswordErrors([]);
    }
    invite.mutate();
  }

  function openInvite() {
    setNotice((current) => (isCreatedRoleNotice(current) ? null : current));
    setActiveFeature("invite");
  }

  function startEdit(member: StaffMember) {
    setEditing(member);
    setEditName(member.display_name);
    setEditRole(member.role_code || member.role);
    setEditStatus(member.status);
    setEditPassword("");
    setEditPasswordErrors([]);
    setNotice(null);
    setActiveFeature("edit");
  }

  function markDirty(roleId: string) {
    setDirtyRoleIds((current) => {
      if (current.has(roleId)) return current;
      const next = new Set(current);
      next.add(roleId);
      return next;
    });
  }

  function permissionsForRole(item: TenantRole) {
    return permissionDrafts[item.id] ?? item.permissions;
  }

  function displayNameForRole(item: TenantRole) {
    return nameDrafts[item.id] ?? item.display_name;
  }

  function isRoleDirty(item: TenantRole) {
    if (!dirtyRoleIds.has(item.id)) return false;
    const name = displayNameForRole(item).trim();
    const perms = [...permissionsForRole(item)].sort().join("|");
    const original = [...item.permissions].sort().join("|");
    return name !== item.display_name || perms !== original;
  }

  function toggleExistingPermission(roleId: string, code: string) {
    markDirty(roleId);
    setPermissionDrafts((current) => {
      const existing = current[roleId] ?? [];
      const next = existing.includes(code)
        ? existing.filter((item) => item !== code)
        : [...existing, code];
      return { ...current, [roleId]: next };
    });
    setMatrixError(null);
  }

  function toggleDraftPermission(key: string, code: string) {
    setDraftColumns((columns) =>
      columns.map((column) => {
        if (column.key !== key) return column;
        const permissions = column.permissions.includes(code)
          ? column.permissions.filter((item) => item !== code)
          : [...column.permissions, code];
        return { ...column, permissions };
      }),
    );
    setMatrixError(null);
  }

  function addRoleColumn() {
    setDraftColumns((columns) => [...columns, newDraftColumn()]);
    setMatrixError(null);
  }

  function updateDraftColumn(key: string, patch: Partial<DraftColumn>) {
    setDraftColumns((columns) =>
      columns.map((column) => (column.key === key ? { ...column, ...patch } : column)),
    );
  }

  function removeDraftColumn(key: string) {
    setDraftColumns((columns) => columns.filter((column) => column.key !== key));
  }

  async function saveExistingRole(item: TenantRole) {
    const display_name = displayNameForRole(item).trim();
    const permissions = permissionsForRole(item);
    if (display_name.length < 2) {
      setMatrixError("Role name must be at least 2 characters.");
      return;
    }
    if (permissions.length === 0) {
      setMatrixError("Select at least one permission before saving.");
      return;
    }
    setBusyRoleKey(item.id);
    setMatrixError(null);
    try {
      const result = await updateTenantRole(email, item.id, {
        display_name,
        permissions,
      });
      setDirtyRoleIds((current) => {
        const next = new Set(current);
        next.delete(item.id);
        return next;
      });
      setPermissionDrafts((current) => ({ ...current, [item.id]: [...result.permissions] }));
      setNameDrafts((current) => ({ ...current, [item.id]: result.display_name }));
      setNotice(`Updated role ${result.display_name}.`);
      await queryClient.invalidateQueries({
        queryKey: ["tenant-roles", email, session?.tenantSlug],
      });
    } catch (error) {
      setMatrixError((error as Error).message);
    } finally {
      setBusyRoleKey(null);
    }
  }

  async function createDraftRole(column: DraftColumn) {
    const code = column.code.trim().toUpperCase();
    const display_name = column.displayName.trim();
    if (code.length < 2 || display_name.length < 2) {
      setMatrixError("New roles need a code and display name (2+ characters each).");
      return;
    }
    if (column.permissions.length === 0) {
      setMatrixError("Select at least one permission for the new role.");
      return;
    }
    setBusyRoleKey(column.key);
    setMatrixError(null);
    try {
      const result = await createTenantRole(email, {
        code,
        display_name,
        description: column.description.trim() || undefined,
        permissions: column.permissions,
      });
      setDraftColumns((columns) => columns.filter((item) => item.key !== column.key));
      setRole(result.code);
      setNotice(`Created role ${result.display_name}.`);
      await queryClient.invalidateQueries({
        queryKey: ["tenant-roles", email, session?.tenantSlug],
      });
    } catch (error) {
      setMatrixError((error as Error).message);
    } finally {
      setBusyRoleKey(null);
    }
  }

  async function saveAllDirty() {
    const dirtyItems = customRoles.filter((item) => isRoleDirty(item));
    const readyDrafts = draftColumns.filter(
      (column) =>
        column.code.trim().length >= 2 &&
        column.displayName.trim().length >= 2 &&
        column.permissions.length > 0,
    );
    if (dirtyItems.length === 0 && readyDrafts.length === 0) {
      setMatrixError("No role changes to save.");
      return;
    }
    setMatrixError(null);
    for (const item of dirtyItems) {
      await saveExistingRole(item);
    }
    for (const column of readyDrafts) {
      await createDraftRole(column);
    }
  }

  const hasPendingMatrixChanges =
    customRoles.some((item) => isRoleDirty(item)) || draftColumns.length > 0;

  return (
    <section className="page-stack">
      <div className="page-heading">
        <h1>User management</h1>
      </div>

      {accessDenied ? (
        <div className="gft-surface card form-section">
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
          <FeatureHub
            tiles={staffTiles}
            activeId={activeFeature}
            onSelect={(id) => {
              if (id === "invite") {
                openInvite();
                return;
              }
              if (id === "employee-details") {
                navigate("/staff/employees");
                return;
              }
              setActiveFeature(id);
            }}
          />

          <FeatureDialog
            open={activeFeature === "matrix"}
            title="Role permissions matrix"
            onClose={() => setActiveFeature(null)}
            wide
          >
          <div className="role-matrix-card">

            {(roles.isLoading || catalog.isLoading) && (
              <p className="muted">Loading roles and permission catalog…</p>
            )}

            {catalogGroups.length > 0 && (
              <div className="role-matrix-wrap">
                <table className="role-matrix">
                  <thead>
                    <tr>
                      <th scope="col" className="role-matrix-feature">
                        Feature
                      </th>
                      {elevatedRoles.map((item) => (
                        <th key={item.id} scope="col" className="role-matrix-role elevated">
                          <div className="role-matrix-role-title">{item.display_name}</div>
                          <div className="role-matrix-role-meta">Elevated, read-only</div>
                        </th>
                      ))}
                      {customRoles.map((item) => (
                        <th key={item.id} scope="col" className="role-matrix-role">
                          <label className="role-matrix-name-field">
                            <span className="visually-hidden">Role name</span>
                            <input
                              value={displayNameForRole(item)}
                              onChange={(event) => {
                                markDirty(item.id);
                                setNameDrafts((current) => ({
                                  ...current,
                                  [item.id]: event.target.value,
                                }));
                                setMatrixError(null);
                              }}
                              aria-label={`Display name for ${item.code}`}
                            />
                          </label>
                          <div className="role-matrix-role-meta">
                            <code>{item.code}</code>
                            {" — "}
                            {item.is_active ? "Active" : "Inactive"}
                            {", "}
                            {item.assignment_count} assigned
                          </div>
                          <div className="role-matrix-role-actions">
                            <button
                              type="button"
                              className="ghost-ink"
                              disabled={busyRoleKey === item.id || !isRoleDirty(item)}
                              onClick={() => void saveExistingRole(item)}
                            >
                              {busyRoleKey === item.id ? "Saving…" : "Save"}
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
                              onClick={() =>
                                setRolePendingDelete({
                                  id: item.id,
                                  display_name: item.display_name,
                                })
                              }
                            >
                              Delete
                            </button>
                          </div>
                        </th>
                      ))}
                      {draftColumns.map((column) => (
                        <th key={column.key} scope="col" className="role-matrix-role draft">
                          <label className="role-matrix-name-field">
                            <span className="visually-hidden">New role name</span>
                            <input
                              value={column.displayName}
                              onChange={(event) =>
                                updateDraftColumn(column.key, {
                                  displayName: event.target.value,
                                })
                              }
                              placeholder="Role name"
                              aria-label="New role display name"
                            />
                          </label>
                          <label className="role-matrix-name-field">
                            <span className="visually-hidden">New role code</span>
                            <input
                              value={column.code}
                              onChange={(event) =>
                                updateDraftColumn(column.key, {
                                  code: event.target.value.toUpperCase(),
                                })
                              }
                              placeholder="CODE"
                              aria-label="New role code"
                            />
                          </label>
                          <div className="role-matrix-role-meta">New custom role</div>
                          <div className="role-matrix-role-actions">
                            <button
                              type="button"
                              className="ghost-ink"
                              disabled={busyRoleKey === column.key}
                              onClick={() => void createDraftRole(column)}
                            >
                              {busyRoleKey === column.key ? "Adding…" : "Add"}
                            </button>
                            <button
                              type="button"
                              className="ghost-ink"
                              onClick={() => removeDraftColumn(column.key)}
                            >
                              Remove
                            </button>
                          </div>
                        </th>
                      ))}
                      <th scope="col" className="role-matrix-add">
                        <button type="button" className="ghost-ink" onClick={addRoleColumn}>
                          + Add role
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {catalogGroups.map(([category, items]) => (
                      <Fragment key={category}>
                        <tr className="role-matrix-category">
                          <th
                            scope="rowgroup"
                            colSpan={
                              2 +
                              elevatedRoles.length +
                              customRoles.length +
                              draftColumns.length
                            }
                          >
                            {category}
                          </th>
                        </tr>
                        {items.map((perm) => (
                          <tr key={perm.code}>
                            <th scope="row" className="role-matrix-feature">
                              <span className="permission-label">{perm.label}</span>
                              <code className="permission-code">{perm.code}</code>
                            </th>
                            {elevatedRoles.map((item) => {
                              const checked = item.permissions.includes(perm.code);
                              return (
                                <td key={item.id} className="role-matrix-cell elevated">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled
                                    readOnly
                                    aria-label={`${item.display_name}: ${perm.label}`}
                                  />
                                </td>
                              );
                            })}
                            {customRoles.map((item) => {
                              const checked = permissionsForRole(item).includes(perm.code);
                              return (
                                <td key={item.id} className="role-matrix-cell">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleExistingPermission(item.id, perm.code)}
                                    aria-label={`${displayNameForRole(item)}: ${perm.label}`}
                                  />
                                </td>
                              );
                            })}
                            {draftColumns.map((column) => (
                              <td key={column.key} className="role-matrix-cell draft">
                                <input
                                  type="checkbox"
                                  checked={column.permissions.includes(perm.code)}
                                  onChange={() => toggleDraftPermission(column.key, perm.code)}
                                  aria-label={`${column.displayName || "New role"}: ${perm.label}`}
                                />
                              </td>
                            ))}
                            <td className="role-matrix-cell add-spacer" aria-hidden="true" />
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {matrixError && (
              <p className="error" role="alert">
                {matrixError}
              </p>
            )}
            {(toggleRole.error || removeRole.error) && (
              <p className="error" role="alert">
                {((toggleRole.error || removeRole.error) as Error).message}
              </p>
            )}

            <div className="form-actions" style={{ marginTop: "0.85rem" }}>
              <button
                type="button"
                disabled={busyRoleKey !== null || !hasPendingMatrixChanges}
                onClick={() => void saveAllDirty()}
              >
                {busyRoleKey ? "Saving…" : "Save matrix changes"}
              </button>
              <button type="button" className="ghost-ink" onClick={addRoleColumn}>
                Add role column
              </button>
            </div>
          </div>
          </FeatureDialog>

          <FeatureDialog
            open={Boolean(rolePendingDelete)}
            title="Delete role"
            description={
              rolePendingDelete
                ? `Delete role ${rolePendingDelete.display_name}? This cannot be undone.`
                : undefined
            }
            onClose={() => setRolePendingDelete(null)}
          >
            <div className="button-row">
              <button
                type="button"
                disabled={removeRole.isPending || !rolePendingDelete}
                onClick={() => {
                  if (!rolePendingDelete) return;
                  const target = customRoles.find((item) => item.id === rolePendingDelete.id);
                  if (target) removeRole.mutate(target);
                  setRolePendingDelete(null);
                }}
              >
                {removeRole.isPending ? "Deleting…" : "Delete role"}
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => setRolePendingDelete(null)}
              >
                Cancel
              </button>
            </div>
          </FeatureDialog>

          <FeatureDialog
            open={activeFeature === "invite"}
            title="Invite user"
            onClose={() => setActiveFeature(null)}
          >
          <form onSubmit={onSubmit}>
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
              {showsWorkforceType(role, roles.data ?? []) && (
                <label className="field">
                  <span>Type</span>
                  <select
                    value={workforceType}
                    onChange={(event) => setWorkforceType(event.target.value)}
                    required
                  >
                    {COMPANY_INVITE_TYPE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <fieldset className="field form-span">
                <legend>Sign-in method</legend>
                <label className="checkbox">
                  <input
                    type="radio"
                    name="invite-method"
                    value="password"
                    checked={inviteMethod === "password"}
                    onChange={() => {
                      setInviteMethod("password");
                      setInviteLink(null);
                    }}
                  />
                  <span>Set a password</span>
                </label>
                <label className="checkbox">
                  <input
                    type="radio"
                    name="invite-method"
                    value="invite"
                    checked={inviteMethod === "invite"}
                    onChange={() => {
                      setInviteMethod("invite");
                      setInvitePassword("");
                      setInvitePasswordErrors([]);
                    }}
                  />
                  <span>Send an invitation link</span>
                </label>
              </fieldset>
              {inviteMethod === "password" && (
                <>
                  <label className="field form-span">
                    <span>Password</span>
                    <input
                      type="password"
                      autoComplete="new-password"
                      minLength={8}
                      value={invitePassword}
                      onChange={(event) => setInvitePassword(event.target.value)}
                      required
                      aria-describedby="invite-user-password-hint"
                    />
                  </label>
                  <small id="invite-user-password-hint" className="field-hint form-span">
                    {PASSWORD_HINT}
                  </small>
                  {invitePasswordErrors.length > 0 && (
                    <ul className="error form-span field-errors" role="alert">
                      {invitePasswordErrors.map((message) => (
                        <li key={message}>{message}</li>
                      ))}
                    </ul>
                  )}
                </>
              )}
              {invite.error && (
                <p className="error form-span" role="alert">
                  {(invite.error as Error).message}
                </p>
              )}
              {notice && !isCreatedRoleNotice(notice) && (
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
                  disabled={
                    invite.isPending ||
                    displayName.trim().length < 2 ||
                    !role ||
                    (inviteMethod === "password" && invitePassword.length === 0)
                  }
                >
                  {invite.isPending
                    ? inviteMethod === "password"
                      ? "Creating account…"
                      : "Sending invitation…"
                    : inviteMethod === "password"
                      ? "Create account"
                      : "Send invitation"}
                </button>
              </div>
            </div>
          </form>
          </FeatureDialog>

          {staff.isLoading && <p className="muted">Loading users…</p>}
          {staff.error && !accessDenied && (
            <p className="error">{(staff.error as Error).message}</p>
          )}
          {staff.data && (
            <>
              <section className="gft-surface card" aria-labelledby="hr-table-heading">
                <div className="form-section-heading">
                  <h2 id="hr-table-heading">HR</h2>
                </div>
                {hrRows.length === 0 ? (
                  <p className="muted">No HR people.</p>
                ) : (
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
                        {hrRows.map((member) => (
                          <tr key={member.membership_id}>
                            <td data-label="Name">{member.display_name}</td>
                            <td data-label="Email">{member.email}</td>
                            <td data-label="Role">{member.role_label || member.role}</td>
                            <td data-label="Status">{formatStatus(member.status)}</td>
                            <td data-label="Actions">
                              <UsersRowActions
                                member={member}
                                resendPending={resend.isPending}
                                onEdit={startEdit}
                                onResend={(id) => {
                                  setNotice(null);
                                  resend.mutate(id);
                                }}
                                onDelete={
                                  canDeletePerson(member, email, session?.membershipRole)
                                    ? setPersonPendingDelete
                                    : undefined
                                }
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="gft-surface card" aria-labelledby="shared-table-heading">
                <div className="form-section-heading">
                  <h2 id="shared-table-heading">Employees, consultants and inhouse employees</h2>
                </div>
                <FilterBar
                  count={countLabel(sharedRows.length, "person", "people")}
                  onClear={sharedKindFilter ? () => setSharedKindFilter("") : undefined}
                >
                  <FilterSelect
                    label="People"
                    all="All"
                    value={sharedKindFilter}
                    options={SHARED_KIND_OPTIONS}
                    onChange={setSharedKindFilter}
                  />
                </FilterBar>
                {sharedRows.length === 0 ? (
                  <p className="muted">No person matches this filter.</p>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th scope="col">Name</th>
                          <th scope="col">Email</th>
                          <th scope="col">Role</th>
                          <th scope="col">Kind</th>
                          <th scope="col">Status</th>
                          <th scope="col">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sharedRows.map((member) => {
                          const kind = sharedKind(member);
                          return (
                            <tr key={member.membership_id}>
                              <td data-label="Name">{member.display_name}</td>
                              <td data-label="Email">{member.email}</td>
                              <td data-label="Role">{member.role_label || member.role}</td>
                              <td data-label="Kind">
                                {kind
                                  ? SHARED_KIND_OPTIONS.find((option) => option.value === kind)?.label
                                  : "—"}
                              </td>
                              <td data-label="Status">{formatStatus(member.status)}</td>
                              <td data-label="Actions">
                                <UsersRowActions
                                  member={member}
                                  resendPending={resend.isPending}
                                  onEdit={startEdit}
                                  onResend={(id) => {
                                    setNotice(null);
                                    resend.mutate(id);
                                  }}
                                  onDelete={
                                    canDeletePerson(member, email, session?.membershipRole)
                                    ? setPersonPendingDelete
                                    : undefined
                                  }
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}

          <FeatureDialog
            open={activeFeature === "edit" && Boolean(editing)}
            title="Edit credential"
            description={editing?.email}
            onClose={() => {
              setEditing(null);
              setActiveFeature(null);
            }}
          >
          {editing && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const nextPassword = editPassword.trim();
                const errors = nextPassword ? passwordPolicyErrors(nextPassword) : [];
                setEditPasswordErrors(errors);
                if (errors.length > 0) {
                  return;
                }
                update.mutate();
              }}
            >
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
                    value={editingSelf ? "ACTIVE" : editStatus}
                    onChange={(event) => setEditStatus(event.target.value)}
                    disabled={editingSelf}
                  >
                    <option value="ACTIVE">Active</option>
                    {!editingSelf && <option value="INVITED">Invited</option>}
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
                    aria-describedby="staff-password-hint"
                  />
                </label>
                <small id="staff-password-hint" className="field-hint form-span">
                  {PASSWORD_HINT}
                </small>
                {editPasswordErrors.length > 0 && (
                  <ul className="error form-span field-errors" role="alert">
                    {editPasswordErrors.map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                  </ul>
                )}
                {update.error && (
                  <p className="error form-span">{(update.error as Error).message}</p>
                )}
                <div className="button-row form-span">
                  <button type="submit" disabled={update.isPending}>
                    {update.isPending ? "Saving…" : "Save changes"}
                  </button>
                  <button
                    type="button"
                    className="ghost-ink"
                    onClick={() => {
                      setEditing(null);
                      setActiveFeature(null);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </form>
          )}
          </FeatureDialog>
          <FeatureConfirmDialog
            open={Boolean(personPendingDelete)}
            title="Delete person"
            description={
              personPendingDelete
                ? `Delete ${personPendingDelete.display_name} (${personPendingDelete.email})? They will not be able to sign in to this company. The record stays saved.`
                : "Delete this person?"
            }
            confirmLabel="Delete"
            busy={removePerson.isPending}
            error={removePerson.error?.message}
            onConfirm={() => {
              if (personPendingDelete) removePerson.mutate(personPendingDelete);
            }}
            onClose={() => {
              if (!removePerson.isPending) {
                setPersonPendingDelete(null);
                removePerson.reset();
              }
            }}
          />
        </>
      )}
    </section>
  );
}
