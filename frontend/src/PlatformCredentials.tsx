import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";

import {
  createPlatformCredential,
  deletePlatformCredential,
  forgotPassword,
  resendPlatformCredentialInvite,
  updatePlatformCredential,
  type PlatformCredential,
  type PlatformTenant,
} from "./api";
import { FeatureDialog } from "./FeatureWorkspace";
import { formatTimestampDateUsa } from "./format";
import { PASSWORD_HINT, passwordPolicyErrors } from "./passwordPolicy";
import {
  countLabel,
  ELEVATED_ROLES,
  formatRole,
  matchesType,
  needsNewInvite,
  personType,
  ROLE_OPTIONS,
  useAddressFilters,
  usePlatformCredentials,
  usePlatformTenants,
} from "./platformData";
import {
  EmptyState,
  FilterBar,
  FilterSelect,
  FormErrors,
  LoadError,
  Loading,
  Notice,
  PageHeader,
  Panel,
  SearchField,
  StatusBadge,
  TypeFilter,
  type NoticeValue,
} from "./platformUi";
import { workforceTypeLabel } from "./workforceTypes";

const STATUS_OPTIONS = [
  { value: "ACTIVE", label: "Active" },
  { value: "INVITED", label: "Invited" },
  { value: "EXPIRED", label: "Invited, no working link" },
  { value: "DISABLED", label: "Blocked" },
];

function matchesRole(role: string, filter: string): boolean {
  if (!filter) return true;
  if (filter === "ADMINS") return ELEVATED_ROLES.has(role);
  if (filter === "EMPLOYEES") return !ELEVATED_ROLES.has(role);
  return role === filter;
}

function matchesStatus(row: PlatformCredential, filter: string): boolean {
  if (!filter) return true;
  return filter === "EXPIRED" ? needsNewInvite(row) : row.status === filter;
}

/** The reset email is sent only to someone who already signs in with a password. */
const canResetPassword = (row: PlatformCredential) => row.status === "ACTIVE" && row.has_password;

function inviteNote(row: PlatformCredential): string | null {
  if (row.status !== "INVITED" || row.invitation_expires_at === undefined) return null;
  if (row.invitation_expires_at === null) return "No working link";
  const day = formatTimestampDateUsa(row.invitation_expires_at);
  return needsNewInvite(row) ? `Link ended ${day}` : `Link ends ${day}`;
}

function useSignInActions(notify: (notice: NoticeValue) => void) {
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
    void queryClient.invalidateQueries({ queryKey: ["platform", "inhouse-students"] });
  };
  const onError = (error: Error) => notify({ tone: "error", text: error.message });
  const resend = useMutation({
    mutationFn: (row: PlatformCredential) => resendPlatformCredentialInvite(row.membership_id),
    onSuccess: (result) => {
      refresh();
      if (result.email_sent) {
        notify({ tone: "success", text: `Invitation resent to ${result.email}.` });
      } else if (result.email_error) {
        notify({
          tone: "error",
          text: `Could not resend invite to ${result.email}: ${result.email_error}`,
          link: result.invite_url,
        });
      } else {
        notify({
          tone: "success",
          text: result.invite_url
            ? `Invitation ready for ${result.email}. Share this enrollment link.`
            : `Invitation refreshed for ${result.email}.`,
          link: result.invite_url,
        });
      }
    },
    onError,
  });
  const reset = useMutation({
    mutationFn: (row: PlatformCredential) => forgotPassword(row.email),
    onSuccess: (_, row) =>
      notify({ tone: "success", text: `Password reset link sent to ${row.email}.` }),
    onError,
  });
  const block = useMutation({
    mutationFn: ({ row, status }: { row: PlatformCredential; status: "ACTIVE" | "DISABLED" }) =>
      updatePlatformCredential(row.membership_id, { status }),
    onSuccess: (result, { status }) => {
      refresh();
      notify({
        tone: "success",
        text: `${status === "DISABLED" ? "Blocked" : "Activated"} ${result.email}.`,
      });
    },
    onError,
  });
  return { refresh, resend, reset, block };
}

type SignInActions = ReturnType<typeof useSignInActions>;

function AddUser({
  tenants,
  company,
  onClose,
  onDone,
}: {
  tenants: PlatformTenant[];
  company: string;
  onClose: () => void;
  onDone: (notice: NoticeValue) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const tenantSlug = picked ?? company;
  const [role, setRole] = useState("COMPANY_ADMIN");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sendInvite, setSendInvite] = useState(true);
  const [errors, setErrors] = useState<string[]>([]);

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
    onSuccess: (result) =>
      onDone({
        tone: "success",
        text: result.email_sent
          ? `Credential created for ${result.email}; invitation email sent.`
          : result.invite_url
            ? `Credential created for ${result.email}. Share this enrollment link.`
            : `Credential created for ${result.email} (${result.status}).`,
        link: result.email_sent ? null : result.invite_url,
      }),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const found = password.trim() ? passwordPolicyErrors(password.trim()) : [];
    setErrors(found);
    if (found.length === 0) create.mutate();
  }

  return (
    <FeatureDialog
      open
      title="Add user"
      description="Adds a company admin or operations manager. Use Invite user for employees."
      onClose={onClose}
      wide
    >
      <form className="form-grid" onSubmit={submit}>
        <label className="field">
          <span>Company</span>
          <select value={tenantSlug} onChange={(event) => setPicked(event.target.value)} required>
            <option value="">Select company</option>
            {tenants.map((tenant) => (
              <option key={tenant.id} value={tenant.slug}>
                {tenant.display_name}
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
            autoComplete="new-password"
            aria-describedby="add-user-password-hint"
          />
        </label>
        <small id="add-user-password-hint" className="field-hint form-span">
          {PASSWORD_HINT}
        </small>
        <FormErrors errors={errors} />
        <label className="checkbox form-span">
          <input
            type="checkbox"
            checked={sendInvite}
            onChange={(event) => setSendInvite(event.target.checked)}
            disabled={Boolean(password.trim())}
          />
          <span>Send enrollment email when no password is set</span>
        </label>
        {create.error && (
          <p className="error form-span" role="alert">
            {create.error.message}
          </p>
        )}
        <div className="form-actions form-span">
          <button type="submit" disabled={create.isPending || !tenantSlug}>
            {create.isPending ? "Creating…" : "Add user"}
          </button>
        </div>
      </form>
    </FeatureDialog>
  );
}

function EditUser({
  row,
  company,
  onClose,
  onDone,
}: {
  row: PlatformCredential;
  company: PlatformTenant | undefined;
  onClose: () => void;
  onDone: (notice: NoticeValue) => void;
}) {
  // Shown inside the dialog, because the page behind it is covered.
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const { refresh, resend } = useSignInActions(setNotice);
  const elevated = ELEVATED_ROLES.has(row.role);
  const [name, setName] = useState(row.display_name);
  const [email, setEmail] = useState(row.email);
  const [role, setRole] = useState(row.role);
  const [status, setStatus] = useState(row.status);
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const update = useMutation({
    mutationFn: () =>
      updatePlatformCredential(row.membership_id, {
        display_name: name,
        email: email.trim().toLowerCase(),
        role: elevated ? role : undefined,
        status,
        password: password.trim() || undefined,
      }),
    onSuccess: (result) => {
      refresh();
      if (result.email_sent) {
        onDone({
          tone: "success",
          text: `Updated ${result.email}. Invitation sent to the current email.`,
        });
      } else if (result.email_error) {
        onDone({
          tone: "error",
          text: `Updated ${result.email}, but invitation email failed: ${result.email_error}`,
          link: result.invite_url,
        });
      } else {
        onDone({
          tone: "success",
          text: result.invite_url
            ? `Updated ${result.email}. Share this enrollment link.`
            : `Updated ${result.email} (${result.status}).`,
          link: result.invite_url,
        });
      }
    },
  });
  const remove = useMutation({
    mutationFn: () => deletePlatformCredential(row.membership_id),
    onSuccess: (result) => {
      refresh();
      onDone({ tone: "success", text: `Deleted credentials for ${result.email}.` });
    },
    onError: () => setConfirmDelete(false),
  });
  const busy = update.isPending || remove.isPending || resend.isPending;
  const failure = update.error ?? remove.error;

  function submit(event: FormEvent) {
    event.preventDefault();
    const found: string[] = [];
    if (password.trim()) {
      found.push(...passwordPolicyErrors(password.trim()));
      if (password.trim() !== passwordConfirm.trim()) {
        found.push("Password and confirm password must match.");
      }
    } else if (passwordConfirm.trim()) {
      found.push("Enter the password before confirming it.");
    }
    setErrors(found);
    if (found.length === 0) update.mutate();
  }

  return (
    <FeatureDialog
      open
      title="Edit user"
      description={[
        company?.legal_name ?? row.tenant_name,
        company && company.display_name !== company.legal_name
          ? `Alias: ${company.display_name}`
          : null,
        company?.ein ? `EIN ${company.ein}` : null,
      ]
        .filter(Boolean)
        .join(" · ")}
      onClose={onClose}
      extraWide
    >
      <form className="form-grid register-company-form" onSubmit={submit} noValidate>
        <label className="field">
          <span>Full name</span>
          <input value={name} onChange={(event) => setName(event.target.value)} required />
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
          <span>Role</span>
          {elevated ? (
            <select value={role} onChange={(event) => setRole(event.target.value)}>
              {ROLE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          ) : (
            <input value={formatRole(row.role)} readOnly />
          )}
        </label>
        <label className="field">
          <span>Status</span>
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="ACTIVE">Active</option>
            <option value="DISABLED">Blocked</option>
            <option value="INVITED">Invited</option>
          </select>
        </label>
        <div className="field">
          <label>
            <span>Password</span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Leave blank to keep current"
              autoComplete="new-password"
              aria-label="Password"
              aria-describedby="edit-password-hint"
            />
          </label>
          <small id="edit-password-hint" className="field-hint">
            {PASSWORD_HINT}
          </small>
        </div>
        <label className="field">
          <span>Confirm password</span>
          <input
            type="password"
            value={passwordConfirm}
            onChange={(event) => setPasswordConfirm(event.target.value)}
            autoComplete="new-password"
          />
        </label>
        <FormErrors errors={errors} />
        {failure && (
          <p className="error form-span" role="alert">
            {failure.message}
          </p>
        )}
        {notice && (
          <div className="form-span">
            <Notice notice={notice} />
          </div>
        )}
        <div className="button-row form-span">
          <button type="submit" disabled={busy}>
            {update.isPending ? "Saving…" : "Save changes"}
          </button>
          {row.status === "INVITED" && (
            <button
              type="button"
              className="ghost-ink"
              disabled={busy}
              onClick={() => resend.mutate(row)}
            >
              {resend.isPending ? "Resending…" : "Resend invite"}
            </button>
          )}
          <button type="button" className="ghost-ink" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          {confirmDelete ? (
            <>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => remove.mutate()}
              >
                {remove.isPending ? "Deleting…" : "Confirm delete"}
              </button>
              <button
                type="button"
                className="ghost-ink"
                disabled={busy}
                onClick={() => setConfirmDelete(false)}
              >
                Keep user
              </button>
            </>
          ) : (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => setConfirmDelete(true)}
            >
              Delete user
            </button>
          )}
        </div>
        {confirmDelete && (
          <p className="form-span">
            Deleting removes this sign-in and any Excel timesheets this person uploaded.
          </p>
        )}
      </form>
    </FeatureDialog>
  );
}

function CredentialRow({
  row,
  company,
  actions,
  onEdit,
}: {
  row: PlatformCredential;
  company: PlatformTenant | undefined;
  actions: SignInActions;
  onEdit: () => void;
}) {
  const legalName = company?.legal_name ?? row.tenant_name ?? "No company";
  const alias = company && company.display_name !== legalName ? company.display_name : null;
  const { resend, reset, block } = actions;
  const resending = resend.isPending && resend.variables.membership_id === row.membership_id;
  const resetting = reset.isPending && reset.variables.membership_id === row.membership_id;
  const changing = block.isPending && block.variables.row.membership_id === row.membership_id;
  const note = inviteNote(row);
  const type = personType(row);
  return (
    <tr>
      <td data-label="Person">
        <strong>{row.display_name}</strong>
        <span className="muted">{row.email}</span>
      </td>
      <td data-label="Company">
        {row.tenant_slug ? (
          <Link to={`/platform/companies?company=${row.tenant_slug}`}>{legalName}</Link>
        ) : (
          <span>{legalName}</span>
        )}
        {alias && <span className="muted">Alias: {alias}</span>}
        {company?.ein && <span className="muted">EIN {company.ein}</span>}
      </td>
      <td data-label="Role">
        {formatRole(row.role)}
        {type && <span className="muted">Type: {workforceTypeLabel(type)}</span>}
      </td>
      <td data-label="Status">
        <StatusBadge status={row.status} />
        {note && <span className="muted">{note}</span>}
      </td>
      <td data-label="Password">{row.has_password ? "Set" : "Not set"}</td>
      <td data-label="Actions">
        <div className="platform-row-actions" role="group" aria-label={row.display_name}>
          <button type="button" className="ghost-ink" onClick={onEdit}>
            Edit user
          </button>
          {row.status === "INVITED" && (
            <button
              type="button"
              className="ghost-ink"
              disabled={resend.isPending}
              onClick={() => resend.mutate(row)}
            >
              {resending ? "Resending…" : "Resend invite"}
            </button>
          )}
          {canResetPassword(row) && (
            <button
              type="button"
              className="ghost-ink"
              disabled={reset.isPending}
              onClick={() => reset.mutate(row)}
            >
              {resetting ? "Sending…" : "Send reset link"}
            </button>
          )}
          {row.status !== "INVITED" && (
            <button
              type="button"
              className="ghost-ink"
              disabled={changing}
              onClick={() =>
                block.mutate({ row, status: row.status === "DISABLED" ? "ACTIVE" : "DISABLED" })
              }
            >
              {row.status === "DISABLED" ? "Activate" : "Block"}
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

export function PlatformCredentials() {
  const filters = useAddressFilters();
  const tenants = usePlatformTenants();
  const credentials = usePlatformCredentials();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<PlatformCredential | null>(null);
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const actions = useSignInActions(setNotice);

  const company = filters.get("company");
  const role = filters.get("role");
  const status = filters.get("status");
  const type = filters.get("type");
  const query = search.trim().toLowerCase();
  const tenantBySlug = new Map((tenants.data ?? []).map((tenant) => [tenant.slug, tenant]));
  const all = credentials.data ?? [];
  const rows = all.filter((row) => {
    const tenant = row.tenant_slug ? tenantBySlug.get(row.tenant_slug) : undefined;
    return (
      (!company || row.tenant_slug === company) &&
      matchesRole(row.role, role) &&
      matchesStatus(row, status) &&
      matchesType(row, type) &&
      [
        row.email,
        row.display_name,
        row.tenant_name ?? "",
        tenant?.legal_name ?? "",
        tenant?.ein ?? "",
        row.role,
        formatRole(row.role),
        row.status === "DISABLED" ? "blocked disabled" : row.status,
      ].some((text) => text.toLowerCase().includes(query))
    );
  });
  const roleOptions = [
    { value: "ADMINS", label: "All admins" },
    { value: "EMPLOYEES", label: "All employees" },
    ...[...new Set(all.map((row) => row.role))]
      .map((value) => ({ value, label: formatRole(value) }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];
  const closeAdd = () => filters.set({ new: "" });

  return (
    <section className="page-stack platform-page">
      <PageHeader
        icon="/platform/credentials"
        title="Credentials"
        description="Who can sign in, for every company."
      >
        <button
          type="button"
          onClick={() => {
            setNotice(null);
            filters.set({ new: "1" });
          }}
        >
          Add user
        </button>
      </PageHeader>
      <Notice notice={notice} />
      <FilterBar
        count={credentials.isSuccess ? countLabel(rows.length, "sign-in", "sign-ins") : undefined}
        onClear={
          company || role || status || type || search
            ? () => {
                setSearch("");
                filters.set({ company: "", role: "", status: "", type: "" });
              }
            : undefined
        }
      >
        <SearchField
          label="Search users"
          placeholder="Name, email, company or EIN"
          value={search}
          onChange={setSearch}
        />
        <FilterSelect
          label="Company"
          all="All companies"
          value={company}
          options={(tenants.data ?? []).map((tenant) => ({
            value: tenant.slug,
            label: tenant.legal_name,
          }))}
          onChange={(value) => filters.set({ company: value })}
        />
        <FilterSelect
          label="Role"
          all="Any role"
          value={role}
          options={roleOptions}
          onChange={(value) => filters.set({ role: value })}
        />
        <FilterSelect
          label="Status"
          all="Any status"
          value={status}
          options={STATUS_OPTIONS}
          onChange={(value) => filters.set({ status: value })}
        />
        <TypeFilter value={type} onChange={(value) => filters.set({ type: value })} />
      </FilterBar>
      <Panel title="Sign-ins">
        {credentials.isPending && <Loading>Loading sign-ins…</Loading>}
        {credentials.error && (
          <LoadError error={credentials.error} onRetry={() => void credentials.refetch()} />
        )}
        {tenants.error && (
          <LoadError error={tenants.error} onRetry={() => void tenants.refetch()} />
        )}
        {credentials.isSuccess && rows.length === 0 && (
          <EmptyState>
            <p>
              {all.length === 0
                ? "No sign-ins yet. Register a company or invite a user to add the first one."
                : "No sign-in matches these filters."}
            </p>
          </EmptyState>
        )}
        {rows.length > 0 && (
          <table className="data-table platform-table">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Company</th>
                <th scope="col">Role</th>
                <th scope="col">Status</th>
                <th scope="col">Password</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <CredentialRow
                  key={row.membership_id}
                  row={row}
                  company={row.tenant_slug ? tenantBySlug.get(row.tenant_slug) : undefined}
                  actions={actions}
                  onEdit={() => {
                    setNotice(null);
                    setEditing(row);
                  }}
                />
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      {filters.get("new") && (
        <AddUser
          tenants={tenants.data ?? []}
          company={company}
          onClose={closeAdd}
          onDone={(result) => {
            actions.refresh();
            closeAdd();
            setNotice(result);
          }}
        />
      )}
      {editing && (
        <EditUser
          key={editing.membership_id}
          row={editing}
          company={editing.tenant_slug ? tenantBySlug.get(editing.tenant_slug) : undefined}
          onClose={() => setEditing(null)}
          onDone={(result) => {
            setEditing(null);
            setNotice(result);
          }}
        />
      )}
    </section>
  );
}
