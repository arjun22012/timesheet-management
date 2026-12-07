import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent } from "react";

import {
  createPlatformCredential,
  createPlatformTenant,
  deletePlatformCredential,
  listPlatformCredentials,
  listPlatformTenants,
  updatePlatformCredential,
  type PlatformCredential,
  type PlatformTenant,
} from "./api";
import { FeatureDialog, FeatureHub, type FeatureTile } from "./FeatureWorkspace";

const ROLE_OPTIONS = [
  { value: "COMPANY_ADMIN", label: "Company Administrator" },
  { value: "OPERATIONS_MANAGER", label: "Operations Manager" },
] as const;

const ELEVATED_ROLES: ReadonlySet<string> = new Set(ROLE_OPTIONS.map((option) => option.value));

function formatRole(role: string): string {
  return (
    ROLE_OPTIONS.find((option) => option.value === role)?.label
    ?? role
      .split("_")
      .map((part) => part.charAt(0) + part.slice(1).toLowerCase())
      .join(" ")
  );
}

function companySummary(
  tenants: PlatformTenant[],
  credentials: PlatformCredential[],
): Array<{
  slug: string;
  name: string;
  status: string;
  total: number;
  active: number;
  blocked: number;
  admins: number;
}> {
  const bySlug = new Map(
    tenants.map((tenant) => [
      tenant.slug,
      {
        slug: tenant.slug,
        name: tenant.display_name,
        status: tenant.status,
        total: 0,
        active: 0,
        blocked: 0,
        admins: 0,
      },
    ]),
  );
  for (const row of credentials) {
    let entry = bySlug.get(row.tenant_slug);
    if (!entry) {
      entry = {
        slug: row.tenant_slug,
        name: row.tenant_name,
        status: "UNKNOWN",
        total: 0,
        active: 0,
        blocked: 0,
        admins: 0,
      };
      bySlug.set(row.tenant_slug, entry);
    }
    entry.total += 1;
    if (row.status === "ACTIVE") entry.active += 1;
    if (row.status === "DISABLED") entry.blocked += 1;
    if (ELEVATED_ROLES.has(row.role)) entry.admins += 1;
  }
  return Array.from(bySlug.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function PlatformCredentials() {
  const queryClient = useQueryClient();
  const tenants = useQuery({ queryKey: ["platform-tenants"], queryFn: listPlatformTenants });
  const credentials = useQuery({
    queryKey: ["platform-credentials"],
    queryFn: listPlatformCredentials,
  });
  const [selectedCompany, setSelectedCompany] = useState<string>("");
  const [tenantSlug, setTenantSlug] = useState("");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState("COMPANY_ADMIN");
  const [password, setPassword] = useState("");
  const [sendInvite, setSendInvite] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeTone, setNoticeTone] = useState<"success" | "error">("success");
  const [editing, setEditing] = useState<PlatformCredential | null>(null);
  const [activeFeature, setActiveFeature] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editRole, setEditRole] = useState("COMPANY_ADMIN");
  const [editStatus, setEditStatus] = useState("ACTIVE");
  const [editPassword, setEditPassword] = useState("");
  const [filter, setFilter] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [companyLegalName, setCompanyLegalName] = useState("");
  const [companyDisplayName, setCompanyDisplayName] = useState("");
  const [companySlug, setCompanySlug] = useState("");
  const [companyAdminName, setCompanyAdminName] = useState("");
  const [companyAdminEmail, setCompanyAdminEmail] = useState("");
  const [companyAdminPassword, setCompanyAdminPassword] = useState("");
  const [companySendInvite, setCompanySendInvite] = useState(true);

  const companies = useMemo(
    () => companySummary(tenants.data ?? [], credentials.data ?? []),
    [credentials.data, tenants.data],
  );

  const filtered = useMemo(() => {
    const rows = credentials.data ?? [];
    const companyScoped = selectedCompany
      ? rows.filter((row) => row.tenant_slug === selectedCompany)
      : rows;
    const q = filter.trim().toLowerCase();
    if (!q) return companyScoped;
    return companyScoped.filter(
      (row) =>
        row.email.toLowerCase().includes(q)
        || row.display_name.toLowerCase().includes(q)
        || row.tenant_slug.toLowerCase().includes(q)
        || row.tenant_name.toLowerCase().includes(q)
        || row.role.toLowerCase().includes(q)
        || row.status.toLowerCase().includes(q),
    );
  }, [credentials.data, filter, selectedCompany]);

  const companyAdmins = useMemo(
    () => filtered.filter((row) => ELEVATED_ROLES.has(row.role)),
    [filtered],
  );
  const employees = useMemo(
    () => filtered.filter((row) => !ELEVATED_ROLES.has(row.role)),
    [filtered],
  );

  const create = useMutation({
    mutationFn: () =>
      createPlatformCredential({
        tenant_slug: tenantSlug,
        email,
        display_name: displayName,
        role,
        password: password.trim() || undefined,
        send_invite: sendInvite && !password.trim(),
      }),
    onSuccess: (result) => {
      setEmail("");
      setDisplayName("");
      setPassword("");
      showSuccess(
        result.email_sent
          ? `Credential created for ${result.email}; invitation email sent.`
          : result.invite_url
            ? `Credential created for ${result.email}. Share enrollment link: ${result.invite_url}`
            : `Credential created for ${result.email} (${result.status}).`,
      );
      queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
    },
    onError: (error: Error) => showError(error.message),
  });

  const createCompany = useMutation({
    mutationFn: () =>
      createPlatformTenant({
        legal_name: companyLegalName.trim(),
        display_name: companyDisplayName.trim() || undefined,
        slug: companySlug.trim() || undefined,
        admin_email: companyAdminEmail.trim() || undefined,
        admin_display_name: companyAdminName.trim() || undefined,
        admin_password: companyAdminPassword.trim() || undefined,
        send_invite: companySendInvite && !companyAdminPassword.trim(),
      }),
    onSuccess: (result) => {
      const admin = result.credential;
      setCompanyLegalName("");
      setCompanyDisplayName("");
      setCompanySlug("");
      setCompanyAdminName("");
      setCompanyAdminEmail("");
      setCompanyAdminPassword("");
      setCompanySendInvite(true);
      setSelectedCompany(result.tenant.slug);
      setTenantSlug(result.tenant.slug);
      setActiveFeature(null);
      showSuccess(
        admin
          ? admin.email_sent
            ? `Created ${result.tenant.display_name}; invitation sent to ${admin.email}.`
            : admin.invite_url
              ? `Created ${result.tenant.display_name}. Share enrollment link: ${admin.invite_url}`
              : `Created ${result.tenant.display_name} with admin ${admin.email} (${admin.status}).`
          : `Created company ${result.tenant.display_name} (${result.tenant.slug}).`,
      );
      void queryClient.invalidateQueries({ queryKey: ["platform-tenants"] });
      void queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
    },
    onError: (error: Error) => showError(error.message),
  });

  const update = useMutation({
    mutationFn: () => {
      const elevated = ELEVATED_ROLES.has(editing!.role);
      return updatePlatformCredential(editing!.membership_id, {
        display_name: editName,
        email: editEmail.trim().toLowerCase(),
        role: elevated ? editRole : undefined,
        status: editStatus,
        password: editPassword.trim() || undefined,
      });
    },
    onSuccess: (result) => {
      setEditing(null);
      setEditPassword("");
      showSuccess(`Updated ${result.email} (${result.status}).`);
      queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
    },
    onError: (error: Error) => showError(error.message),
  });

  function showSuccess(message: string) {
    setNoticeTone("success");
    setNotice(message);
  }

  function showError(message: string) {
    setNoticeTone("error");
    setNotice(message);
  }

  const remove = useMutation({
    mutationFn: (membershipId: string) => deletePlatformCredential(membershipId),
    onSuccess: (result) => {
      setDeletingId(null);
      if (editing?.membership_id === result.membership_id) {
        setEditing(null);
      }
      showSuccess(`Deleted credentials for ${result.email}.`);
      queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
    },
    onError: (error: Error) => {
      setDeletingId(null);
      showError(error.message);
    },
  });

  function onCreate(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    create.mutate();
  }

  function onCreateCompany(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    if (companyAdminEmail.trim() && !companyAdminName.trim()) {
      showError("Enter the first admin name when provisioning an admin email.");
      return;
    }
    createCompany.mutate();
  }

  function startEdit(row: PlatformCredential) {
    setEditing(row);
    setEditName(row.display_name);
    setEditEmail(row.email);
    setEditRole(ELEVATED_ROLES.has(row.role) ? row.role : "COMPANY_ADMIN");
    setEditStatus(
      row.status === "DISABLED" ? "DISABLED" : row.status === "INVITED" ? "INVITED" : "ACTIVE",
    );
    setEditPassword("");
    setNotice(null);
    setActiveFeature("edit");
  }

  function quickStatus(row: PlatformCredential, status: "ACTIVE" | "DISABLED") {
    setNotice(null);
    updatePlatformCredential(row.membership_id, { status })
      .then((result) => {
        showSuccess(
          status === "DISABLED" ? `Blocked ${result.email}.` : `Activated ${result.email}.`,
        );
        queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
      })
      .catch((error: Error) => {
        showError(error.message);
      });
  }

  function confirmDelete(row: PlatformCredential) {
    setNotice(null);
    setDeletingId(row.membership_id);
  }

  function renderUserRows(rows: PlatformCredential[]) {
    if (rows.length === 0) {
      return <p className="muted">No users in this group.</p>;
    }
    return (
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Company</th>
              <th scope="col">Name</th>
              <th scope="col">Email</th>
              <th scope="col">Role</th>
              <th scope="col">Status</th>
              <th scope="col">Password</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.membership_id}>
                <td>
                  {row.tenant_name}
                  <div className="muted">{row.tenant_slug}</div>
                </td>
                <td>{row.display_name}</td>
                <td>{row.email}</td>
                <td>{formatRole(row.role)}</td>
                <td>
                  <span className={`badge ${row.status.toLowerCase()}`}>{row.status}</span>
                </td>
                <td>{row.has_password ? "Set" : "Not set"}</td>
                <td>
                  {deletingId === row.membership_id ? (
                    <div className="button-row">
                      <button
                        type="button"
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(row.membership_id)}
                      >
                        {remove.isPending ? "Deleting…" : "Confirm delete"}
                      </button>
                      <button
                        type="button"
                        className="ghost-ink"
                        disabled={remove.isPending}
                        onClick={() => setDeletingId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="button-row">
                      <button type="button" className="ghost-ink" onClick={() => startEdit(row)}>
                        Edit
                      </button>
                      {row.status === "DISABLED" ? (
                        <button
                          type="button"
                          className="ghost-ink"
                          onClick={() => quickStatus(row, "ACTIVE")}
                        >
                          Activate
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="ghost-ink"
                          onClick={() => quickStatus(row, "DISABLED")}
                        >
                          Block
                        </button>
                      )}
                      <button
                        type="button"
                        className="ghost-ink"
                        onClick={() => confirmDelete(row)}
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
    );
  }

  const selectedLabel =
    companies.find((company) => company.slug === selectedCompany)?.name ?? "all companies";

  return (
    <div className="page-stack platform-credentials">
      <section className="card form-section platform-filter-card" aria-label="Company filter">
        <div className="form-section-heading">
          <h2>Company filter</h2>
          <p className="muted">
            {(credentials.data ?? []).length} users across {companies.length} companies. Select a
            company to narrow both lists below.
          </p>
        </div>
        {(tenants.isLoading || credentials.isLoading) && <p className="muted">Loading companies…</p>}
        {(tenants.error || credentials.error) && (
          <p className="error" role="alert">
            {(tenants.error || credentials.error)?.message}
          </p>
        )}
        {!tenants.isLoading && !credentials.isLoading && companies.length === 0 && (
          <p className="muted">No companies yet.</p>
        )}
        {companies.length > 0 && (
          <div className="platform-filter-bar" role="toolbar" aria-label="Filter by company">
            <button
              type="button"
              className={`platform-filter-chip${!selectedCompany ? " active" : ""}`}
              aria-pressed={!selectedCompany}
              onClick={() => setSelectedCompany("")}
            >
              All companies
              <span className="platform-filter-meta">{(credentials.data ?? []).length}</span>
            </button>
            {companies.map((company) => (
              <button
                key={company.slug}
                type="button"
                className={`platform-filter-chip${selectedCompany === company.slug ? " active" : ""}`}
                aria-pressed={selectedCompany === company.slug}
                title={`${company.total} users — ${company.admins} admins, ${company.active} active, ${company.blocked} blocked`}
                onClick={() => {
                  setSelectedCompany(company.slug);
                  setTenantSlug(company.slug);
                }}
              >
                {company.name}
                <span className="platform-filter-meta">{company.total}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <FeatureHub
        tiles={
          [
            {
              id: "create-company",
              title: "Create company",
              description: "Bootstrap a tenant from scratch with an optional first admin.",
            },
            {
              id: "add",
              title: "Add user",
              description: "Provision a company admin or operations manager.",
            },
            {
              id: "admins",
              title: "Company credentials",
              description: `Administrators and managers for ${selectedLabel}.`,
              meta: `${companyAdmins.length} users`,
            },
            {
              id: "employees",
              title: "Employee list",
              description: `Non-admin memberships for ${selectedLabel}.`,
              meta: `${employees.length} users`,
            },
          ] satisfies FeatureTile[]
        }
        activeId={activeFeature}
        onSelect={setActiveFeature}
      />

      {notice && (
        <p
          className={noticeTone === "error" ? "error" : "success-note"}
          role={noticeTone === "error" ? "alert" : "status"}
        >
          {notice}
        </p>
      )}

      <FeatureDialog
        open={activeFeature === "create-company"}
        title="Create company"
        description="Manually create an ACTIVE company workspace. Optionally provision the first company administrator with a password or enrollment email."
        onClose={() => setActiveFeature(null)}
        wide
      >
        <form className="form-grid" onSubmit={onCreateCompany}>
          <label className="field">
            <span>Legal company name</span>
            <input
              value={companyLegalName}
              onChange={(event) => setCompanyLegalName(event.target.value)}
              required
              minLength={2}
            />
          </label>
          <label className="field">
            <span>Display name (optional)</span>
            <input
              value={companyDisplayName}
              onChange={(event) => setCompanyDisplayName(event.target.value)}
              minLength={2}
              placeholder="Defaults to legal name"
            />
          </label>
          <label className="field">
            <span>Slug (optional)</span>
            <input
              value={companySlug}
              onChange={(event) => setCompanySlug(event.target.value.toLowerCase())}
              minLength={3}
              pattern="[a-z0-9-]+"
              placeholder="Auto-generated from name"
            />
          </label>
          <label className="field">
            <span>First admin name (optional)</span>
            <input
              value={companyAdminName}
              onChange={(event) => setCompanyAdminName(event.target.value)}
              minLength={2}
            />
          </label>
          <label className="field">
            <span>First admin email (optional)</span>
            <input
              type="email"
              value={companyAdminEmail}
              onChange={(event) => setCompanyAdminEmail(event.target.value)}
            />
          </label>
          <label className="field">
            <span>Admin password (optional)</span>
            <input
              type="password"
              minLength={8}
              value={companyAdminPassword}
              onChange={(event) => setCompanyAdminPassword(event.target.value)}
              placeholder="Leave blank to invite"
            />
          </label>
          <label className="checkbox form-span">
            <input
              type="checkbox"
              checked={companySendInvite}
              onChange={(event) => setCompanySendInvite(event.target.checked)}
              disabled={Boolean(companyAdminPassword.trim()) || !companyAdminEmail.trim()}
            />
            <span>Send enrollment email when admin email is set without a password</span>
          </label>
          {createCompany.error && (
            <p className="error form-span">{(createCompany.error as Error).message}</p>
          )}
          <div className="form-actions form-span">
            <button type="submit" disabled={createCompany.isPending || !companyLegalName.trim()}>
              {createCompany.isPending ? "Creating…" : "Create company"}
            </button>
          </div>
        </form>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "add"}
        title="Add user"
        description="Provision a company administrator or operations manager. Set a temporary password, or send an enrollment email."
        onClose={() => setActiveFeature(null)}
        wide
      >
        <form className="form-grid" onSubmit={onCreate}>
          <label className="field">
            <span>Company</span>
            <select
              value={tenantSlug}
              onChange={(event) => setTenantSlug(event.target.value)}
              required
            >
              <option value="">Select company</option>
              {tenants.data?.map((tenant) => (
                <option key={tenant.id} value={tenant.slug}>
                  {tenant.display_name} ({tenant.slug}, {tenant.status})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Role</span>
            <select value={role} onChange={(event) => setRole(event.target.value)}>
              {ROLE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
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
            <span>Email</span>
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <label className="field">
            <span>Temporary password (optional)</span>
            <input
              type="password"
              minLength={8}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Leave blank to invite"
            />
          </label>
          <label className="checkbox form-span">
            <input
              type="checkbox"
              checked={sendInvite}
              onChange={(event) => setSendInvite(event.target.checked)}
              disabled={Boolean(password.trim())}
            />
            <span>Send enrollment email when no password is set</span>
          </label>
          {create.error && <p className="error form-span">{(create.error as Error).message}</p>}
          <div className="form-actions form-span">
            <button type="submit" disabled={create.isPending || !tenantSlug}>
              {create.isPending ? "Creating…" : "Add user"}
            </button>
          </div>
        </form>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "admins"}
        title="Company credentials"
        description={`Company administrators and operations managers for ${selectedLabel}.`}
        onClose={() => setActiveFeature(null)}
        wide
      >
        <label className="field filter-field">
          <span>Search users</span>
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Search email, name, company, role, status"
          />
        </label>
        {credentials.isLoading && <p className="muted">Loading credentials…</p>}
        {credentials.error && <p className="error">{(credentials.error as Error).message}</p>}
        {!credentials.isLoading && renderUserRows(companyAdmins)}
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "employees"}
        title="Employee list"
        description={`Non-admin memberships for ${selectedLabel}. Edit email or password, block, activate, or delete.`}
        onClose={() => setActiveFeature(null)}
        wide
      >
        {!credentials.isLoading && renderUserRows(employees)}
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "edit" && Boolean(editing)}
        title="Edit credential"
        description={
          editing
            ? [editing.display_name, editing.email, editing.tenant_name]
                .filter(Boolean)
                .join(" — ")
            : undefined
        }
        onClose={() => {
          setEditing(null);
          setActiveFeature(null);
        }}
        wide
      >
      {editing && (
        <section>
          <form
            className="form-grid"
            onSubmit={(event) => {
              event.preventDefault();
              update.mutate();
            }}
          >
            <label className="field">
              <span>Full name</span>
              <input value={editName} onChange={(event) => setEditName(event.target.value)} required />
            </label>
            <label className="field">
              <span>Email</span>
              <input
                type="email"
                value={editEmail}
                onChange={(event) => setEditEmail(event.target.value)}
                required
              />
            </label>
            {ELEVATED_ROLES.has(editing.role) ? (
              <label className="field">
                <span>Role</span>
                <select value={editRole} onChange={(event) => setEditRole(event.target.value)}>
                  {ROLE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="field">
                <span>Role</span>
                <input value={formatRole(editing.role)} readOnly />
              </label>
            )}
            <label className="field">
              <span>Status</span>
              <select value={editStatus} onChange={(event) => setEditStatus(event.target.value)}>
                <option value="ACTIVE">Active</option>
                <option value="DISABLED">Blocked</option>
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
            {update.error && <p className="error form-span">{(update.error as Error).message}</p>}
            <div className="button-row form-span">
              <button type="submit" disabled={update.isPending || remove.isPending}>
                {update.isPending ? "Saving…" : "Save changes"}
              </button>
              <button
                type="button"
                className="ghost-ink"
                disabled={remove.isPending}
                onClick={() => {
                  setEditing(null);
                  setActiveFeature(null);
                }}
              >
                Cancel
              </button>
              {deletingId === editing.membership_id ? (
                <>
                  <button
                    type="button"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(editing.membership_id)}
                  >
                    {remove.isPending ? "Deleting…" : "Confirm delete"}
                  </button>
                  <button
                    type="button"
                    className="ghost-ink"
                    disabled={remove.isPending}
                    onClick={() => setDeletingId(null)}
                  >
                    Keep user
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="ghost-ink"
                  onClick={() => confirmDelete(editing)}
                >
                  Delete user
                </button>
              )}
            </div>
          </form>
        </section>
      )}
      </FeatureDialog>
    </div>
  );
}
