import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent } from "react";

import {
  createPlatformCredential,
  listPlatformCredentials,
  listPlatformTenants,
  updatePlatformCredential,
  type PlatformCredential,
} from "./api";

const ROLE_OPTIONS = [
  { value: "COMPANY_ADMIN", label: "Company Administrator" },
  { value: "OPERATIONS_MANAGER", label: "Operations Manager" },
] as const;

const ELEVATED_ROLES: ReadonlySet<string> = new Set(ROLE_OPTIONS.map((option) => option.value));

function formatRole(role: string): string {
  return ROLE_OPTIONS.find((option) => option.value === role)?.label
    ?? role
      .split("_")
      .map((part) => part.charAt(0) + part.slice(1).toLowerCase())
      .join(" ");
}

export function PlatformCredentials() {
  const queryClient = useQueryClient();
  const tenants = useQuery({ queryKey: ["platform-tenants"], queryFn: listPlatformTenants });
  const credentials = useQuery({
    queryKey: ["platform-credentials"],
    queryFn: listPlatformCredentials,
  });
  const [tenantSlug, setTenantSlug] = useState("");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState("COMPANY_ADMIN");
  const [password, setPassword] = useState("");
  const [sendInvite, setSendInvite] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<PlatformCredential | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editRole, setEditRole] = useState("COMPANY_ADMIN");
  const [editStatus, setEditStatus] = useState("ACTIVE");
  const [editPassword, setEditPassword] = useState("");
  const [filter, setFilter] = useState("");

  const filtered = useMemo(() => {
    const rows = credentials.data ?? [];
    const q = filter.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (row) =>
        row.email.toLowerCase().includes(q)
        || row.display_name.toLowerCase().includes(q)
        || row.tenant_slug.toLowerCase().includes(q)
        || row.tenant_name.toLowerCase().includes(q)
        || row.role.toLowerCase().includes(q)
        || row.status.toLowerCase().includes(q),
    );
  }, [credentials.data, filter]);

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
      setNotice(
        result.email_sent
          ? `Credential created for ${result.email}; invitation email sent.`
          : result.invite_url
            ? `Credential created for ${result.email}. Share enrollment link: ${result.invite_url}`
            : `Credential created for ${result.email} (${result.status}).`,
      );
      queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
    },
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
      setNotice(`Updated ${result.email} (${result.status}).`);
      queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
    },
  });

  function onCreate(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    create.mutate();
  }

  function startEdit(row: PlatformCredential) {
    setEditing(row);
    setEditName(row.display_name);
    setEditEmail(row.email);
    setEditRole(ELEVATED_ROLES.has(row.role) ? row.role : "COMPANY_ADMIN");
    setEditStatus(row.status === "DISABLED" ? "DISABLED" : row.status === "INVITED" ? "INVITED" : "ACTIVE");
    setEditPassword("");
    setNotice(null);
  }

  function quickStatus(row: PlatformCredential, status: "ACTIVE" | "DISABLED") {
    setNotice(null);
    updatePlatformCredential(row.membership_id, { status })
      .then((result) => {
        setNotice(
          status === "DISABLED"
            ? `Blocked ${result.email}.`
            : `Activated ${result.email}.`,
        );
        queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
      })
      .catch((error: Error) => {
        setNotice(error.message);
      });
  }

  return (
    <div className="page-stack">
      <section className="card form-section">
        <div className="form-section-heading">
          <h2>Create credential</h2>
          <p className="muted">
            Provision a company admin or operations login. Set a temporary password, or send an
            enrollment email.
          </p>
        </div>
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
                  {tenant.display_name} ({tenant.slug}) · {tenant.status}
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
              {create.isPending ? "Creating…" : "Create credential"}
            </button>
          </div>
        </form>
      </section>

      <section className="card form-section">
        <div className="form-section-heading">
          <h2>Directory</h2>
          <p className="muted">
            Name, email, company, role, and status across tenants. Block, activate, or update
            login details — no company operational data.
          </p>
        </div>
        <label className="field filter-field">
          <span>Filter</span>
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Search email, name, company, role, status"
          />
        </label>
        {notice && (
          <p className="success-note" role="status">
            {notice}
          </p>
        )}
        {credentials.isLoading && <p className="muted">Loading credentials…</p>}
        {credentials.error && <p className="error">{(credentials.error as Error).message}</p>}
        {filtered.length === 0 && !credentials.isLoading && (
          <p className="muted">No credentials match this filter.</p>
        )}
        {filtered.length > 0 && (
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
                {filtered.map((row) => (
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
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editing && (
        <section className="card form-section">
          <div className="form-section-heading">
            <h2>Edit credential</h2>
            <p className="muted">
              {editing.email} · {editing.tenant_name}
            </p>
          </div>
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
              <button type="submit" disabled={update.isPending}>
                {update.isPending ? "Saving…" : "Save changes"}
              </button>
              <button type="button" className="ghost-ink" onClick={() => setEditing(null)}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
