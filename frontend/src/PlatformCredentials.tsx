import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FormEvent } from "react";

import {
  createPlatformCredential,
  createPlatformTenant,
  deletePlatformCredential,
  listPlatformCredentials,
  listPlatformTenants,
  resendPlatformCredentialInvite,
  updatePlatformCredential,
  updatePlatformTenant,
  type PlatformCredential,
  type PlatformTenant,
} from "./api";
import { FeatureDialog, FeatureHub, type FeatureTile } from "./FeatureWorkspace";
import {
  formatEin,
  isValidEin,
  PASSWORD_HINT,
  passwordPolicyErrors,
} from "./passwordPolicy";
import { workforceTypeLabel } from "./workforceTypes";

const ROLE_OPTIONS = [
  { value: "COMPANY_ADMIN", label: "Company Administrator" },
  { value: "OPERATIONS_MANAGER", label: "Operations Manager" },
] as const;

const ELEVATED_ROLES: ReadonlySet<string> = new Set(ROLE_OPTIONS.map((option) => option.value));

function countLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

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
  id: string;
  slug: string;
  name: string;
  legalName: string;
  ein: string | null;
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
        id: tenant.id,
        slug: tenant.slug,
        name: tenant.display_name,
        legalName: tenant.legal_name,
        ein: tenant.ein,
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
        id: row.tenant_id,
        slug: row.tenant_slug,
        name: row.tenant_name,
        legalName: row.tenant_name,
        ein: null,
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
  const [createPasswordErrors, setCreatePasswordErrors] = useState<string[]>([]);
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
  const [companyEin, setCompanyEin] = useState("");
  const [companyAdminName, setCompanyAdminName] = useState("");
  const [companyAdminEmail, setCompanyAdminEmail] = useState("");
  const [companyAdminPassword, setCompanyAdminPassword] = useState("");
  const [companyAdminPasswordConfirm, setCompanyAdminPasswordConfirm] = useState("");
  const [companySendInvite, setCompanySendInvite] = useState(true);
  const [companyFormErrors, setCompanyFormErrors] = useState<string[]>([]);
  const [editCompanyId, setEditCompanyId] = useState("");
  const [editCompanyLegalName, setEditCompanyLegalName] = useState("");
  const [editCompanyDisplayName, setEditCompanyDisplayName] = useState("");
  const [editCompanyEin, setEditCompanyEin] = useState("");
  const [editCompanyErrors, setEditCompanyErrors] = useState<string[]>([]);
  const [editPasswordConfirm, setEditPasswordConfirm] = useState("");
  const [editPasswordErrors, setEditPasswordErrors] = useState<string[]>([]);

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
    return companyScoped.filter((row) => {
      const company = companyForSlug(row.tenant_slug);
      return (
        row.email.toLowerCase().includes(q)
        || row.display_name.toLowerCase().includes(q)
        || row.tenant_slug.toLowerCase().includes(q)
        || row.tenant_name.toLowerCase().includes(q)
        || (company?.legalName ?? "").toLowerCase().includes(q)
        || (company?.name ?? "").toLowerCase().includes(q)
        || (company?.ein ?? "").toLowerCase().includes(q)
        || row.role.toLowerCase().includes(q)
        || row.status.toLowerCase().includes(q)
      );
    });
  }, [companies, credentials.data, filter, selectedCompany]);

  const companyAdmins = useMemo(
    () => filtered.filter((row) => ELEVATED_ROLES.has(row.role)),
    [filtered],
  );
  const employees = useMemo(
    () => filtered.filter((row) => !ELEVATED_ROLES.has(row.role)),
    [filtered],
  );

  const scopedCompanies = useMemo(
    () => (selectedCompany ? companies.filter((company) => company.slug === selectedCompany) : companies),
    [companies, selectedCompany],
  );
  const scopedTenants = useMemo(
    () =>
      selectedCompany
        ? (tenants.data ?? []).filter((tenant) => tenant.slug === selectedCompany)
        : (tenants.data ?? []),
    [selectedCompany, tenants.data],
  );

  const featureTiles = useMemo<FeatureTile[]>(() => {
    const tiles: FeatureTile[] = [];
    if (!selectedCompany) {
      tiles.push({ id: "create-company", title: "Register company" });
    }
    tiles.push(
      { id: "edit-company", title: "Edit company" },
      { id: "add", title: "Add user" },
      {
        id: "admins",
        title: "Company credentials",
        meta: countLabel(companyAdmins.length, "user", "users"),
      },
      {
        id: "employees",
        title: "Employee list",
        meta: countLabel(employees.length, "user", "users"),
      },
    );
    return tiles;
  }, [companyAdmins.length, employees.length, selectedCompany]);

  useEffect(() => {
    if (selectedCompany && activeFeature === "create-company") {
      setActiveFeature(null);
    }
  }, [activeFeature, selectedCompany]);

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
        display_name: companyDisplayName.trim(),
        ein: formatEin(companyEin),
        admin_email: companyAdminEmail.trim() || undefined,
        admin_display_name: companyAdminName.trim(),
        admin_password: companyAdminPassword.trim() || undefined,
        send_invite: companySendInvite && !companyAdminPassword.trim(),
      }),
    onSuccess: (result) => {
      const admin = result.credential;
      setCompanyLegalName("");
      setCompanyDisplayName("");
      setCompanyEin("");
      setCompanyAdminName("");
      setCompanyAdminEmail("");
      setCompanyAdminPassword("");
      setCompanyAdminPasswordConfirm("");
      setCompanyFormErrors([]);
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
          : `Registered company ${result.tenant.display_name}.`,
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
      setEditPasswordConfirm("");
      setEditPasswordErrors([]);
      if (result.email_sent) {
        showSuccess(`Updated ${result.email}. Invitation sent to the current email.`);
      } else if (result.email_error) {
        showError(
          `Updated ${result.email}, but invitation email failed: ${result.email_error}`,
        );
      } else if (result.invite_url) {
        showSuccess(
          `Updated ${result.email}. Share enrollment link: ${result.invite_url}`,
        );
      } else {
        showSuccess(`Updated ${result.email} (${result.status}).`);
      }
      queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
    },
    onError: (error: Error) => showError(error.message),
  });

  const resendInvite = useMutation({
    mutationFn: (membershipId: string) => resendPlatformCredentialInvite(membershipId),
    onSuccess: (result) => {
      if (result.email_sent) {
        showSuccess(`Invitation resent to ${result.email}.`);
      } else if (result.email_error) {
        showError(`Could not resend invite to ${result.email}: ${result.email_error}`);
      } else if (result.invite_url) {
        showSuccess(`Invitation ready for ${result.email}. Share link: ${result.invite_url}`);
      } else {
        showSuccess(`Invitation refreshed for ${result.email}.`);
      }
      void queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
    },
    onError: (error: Error) => showError(error.message),
  });

  const updateCompany = useMutation({
    mutationFn: () =>
      updatePlatformTenant(editCompanyId, {
        legal_name: editCompanyLegalName.trim(),
        display_name: editCompanyDisplayName.trim(),
        ein: formatEin(editCompanyEin),
      }),
    onSuccess: (result) => {
      setEditCompanyErrors([]);
      showSuccess(`Updated ${result.display_name}.`);
      void queryClient.invalidateQueries({ queryKey: ["platform-tenants"] });
      void queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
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
    const nextPassword = password.trim();
    const errors = nextPassword ? passwordPolicyErrors(nextPassword) : [];
    setCreatePasswordErrors(errors);
    if (errors.length > 0) {
      return;
    }
    create.mutate();
  }

  function onCreateCompany(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    const errors: string[] = [];
    if (companyLegalName.trim().length < 2) {
      errors.push("Enter the company name.");
    }
    if (companyDisplayName.trim().length < 2) {
      errors.push("Enter the display name.");
    }
    if (!isValidEin(companyEin)) {
      errors.push("Enter EIN as XX-XXXXXXX.");
    }
    if (companyAdminName.trim().length < 2) {
      errors.push("Enter the admin name.");
    }
    const password = companyAdminPassword.trim();
    if (password) {
      errors.push(...passwordPolicyErrors(password));
      if (password !== companyAdminPasswordConfirm.trim()) {
        errors.push("Password and confirm password must match.");
      }
    } else if (companyAdminPasswordConfirm.trim()) {
      errors.push("Enter the password before confirming it.");
    }
    setCompanyFormErrors(errors);
    if (errors.length > 0) {
      return;
    }
    createCompany.mutate();
  }

  function loadCompanyForEdit(slug: string) {
    const company = companies.find((row) => row.slug === slug);
    setEditCompanyId(company?.id ?? "");
    setEditCompanyLegalName(company?.legalName ?? company?.name ?? "");
    setEditCompanyDisplayName(company?.name ?? "");
    setEditCompanyEin(company?.ein ?? "");
    setEditCompanyErrors([]);
  }

  function onUpdateCompany(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    const errors: string[] = [];
    if (!editCompanyId) {
      errors.push("Select a company to edit.");
    }
    if (editCompanyLegalName.trim().length < 2) {
      errors.push("Enter the company name.");
    }
    if (editCompanyDisplayName.trim().length < 2) {
      errors.push("Enter the display name.");
    }
    if (!isValidEin(editCompanyEin)) {
      errors.push("Enter EIN as XX-XXXXXXX.");
    }
    setEditCompanyErrors(errors);
    if (errors.length > 0) {
      return;
    }
    updateCompany.mutate();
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
    setEditPasswordConfirm("");
    setEditPasswordErrors([]);
    setNotice(null);
    setActiveFeature("edit");
  }

  function onUpdateCredential(event: FormEvent) {
    event.preventDefault();
    const password = editPassword.trim();
    const errors: string[] = [];
    if (password) {
      errors.push(...passwordPolicyErrors(password));
      if (password !== editPasswordConfirm.trim()) {
        errors.push("Password and confirm password must match.");
      }
    } else if (editPasswordConfirm.trim()) {
      errors.push("Enter the password before confirming it.");
    }
    setEditPasswordErrors(errors);
    if (errors.length > 0) {
      return;
    }
    update.mutate();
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

  function companyForSlug(slug: string) {
    return companies.find((company) => company.slug === slug);
  }

  function openCompanyEditor(slug: string) {
    loadCompanyForEdit(slug);
    setEditing(null);
    setActiveFeature("edit-company");
  }

  function renderCompanyCell(row: PlatformCredential) {
    const company = companyForSlug(row.tenant_slug);
    const legalName = company?.legalName || row.tenant_name;
    const alias = company?.name || row.tenant_name;
    const ein = company?.ein;
    return (
      <div className="company-identity-cell">
        <strong>{legalName}</strong>
        {alias && alias !== legalName ? <span className="muted">Alias: {alias}</span> : null}
        {ein ? <span className="muted">EIN {ein}</span> : null}
      </div>
    );
  }

  function renderPersonCell(row: PlatformCredential) {
    return (
      <div className="credentials-person-cell">
        <strong>{row.display_name}</strong>
        <span className="muted">{row.email}</span>
      </div>
    );
  }

  function renderUserRows(
    rows: PlatformCredential[],
    options?: { showCompany?: boolean; showEditCompany?: boolean },
  ) {
    if (rows.length === 0) {
      return <p className="muted">No users in this group.</p>;
    }
    const showCompany = options?.showCompany ?? !selectedCompany;
    const showEditCompany = options?.showEditCompany ?? showCompany;
    return (
      <div className="table-wrap credentials-table-wrap">
        <table
          className={`data-table credentials-data-table${showCompany ? " has-company" : " company-scoped"}`}
        >
          <thead>
            <tr>
              {showCompany ? <th scope="col">Company</th> : null}
              <th scope="col">Person</th>
              <th scope="col">Role</th>
              <th scope="col">Status</th>
              <th scope="col">Password</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.membership_id}>
                {showCompany ? <td>{renderCompanyCell(row)}</td> : null}
                <td>{renderPersonCell(row)}</td>
                <td className="credentials-role-cell">
                  {formatRole(row.role)}
                  {ELEVATED_ROLES.has(row.role) ? null : (
                    <span className="muted credentials-type">
                      Type: {workforceTypeLabel(row.workforce_type)}
                    </span>
                  )}
                </td>
                <td className="credentials-status-cell">
                  <span className={`badge ${row.status.toLowerCase()}`}>{row.status}</span>
                </td>
                <td className="credentials-access-cell">
                  {row.has_password ? "Set" : "Not set"}
                </td>
                <td className="credentials-actions-cell">
                  {deletingId === row.membership_id ? (
                    <div className="credentials-row-actions is-confirm">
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
                    <div className="credentials-row-actions">
                      <button type="button" className="ghost-ink" onClick={() => startEdit(row)}>
                        Edit user
                      </button>
                      {row.status === "INVITED" ? (
                        <button
                          type="button"
                          className="ghost-ink"
                          disabled={resendInvite.isPending}
                          onClick={() => resendInvite.mutate(row.membership_id)}
                        >
                          {resendInvite.isPending ? "Resending…" : "Resend invite"}
                        </button>
                      ) : null}
                      {showEditCompany ? (
                        <button
                          type="button"
                          className="ghost-ink"
                          onClick={() => openCompanyEditor(row.tenant_slug)}
                        >
                          Edit company
                        </button>
                      ) : null}
                      {row.status === "DISABLED" ? (
                        <button
                          type="button"
                          className="ghost-ink"
                          onClick={() => quickStatus(row, "ACTIVE")}
                        >
                          Activate
                        </button>
                      ) : row.status !== "INVITED" ? (
                        <button
                          type="button"
                          className="ghost-ink"
                          onClick={() => quickStatus(row, "DISABLED")}
                        >
                          Block
                        </button>
                      ) : null}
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

  return (
    <div className="page-stack platform-credentials">
      <section className="gft-surface card form-section platform-filter-card" aria-label="Company filter">
        <div className="form-section-heading">
          <h2>Company filter</h2>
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
              <span className="platform-filter-meta">
                {countLabel(companies.length, "company", "companies")}
              </span>
            </button>
            {companies.map((company) => (
              <button
                key={company.slug}
                type="button"
                className={`platform-filter-chip${selectedCompany === company.slug ? " active" : ""}`}
                aria-pressed={selectedCompany === company.slug}
                title={`${countLabel(company.total, "user", "users")} — ${company.admins} admins, ${company.active} active, ${company.blocked} blocked`}
                onClick={() => {
                  setSelectedCompany(company.slug);
                  setTenantSlug(company.slug);
                }}
              >
                {company.name}
                <span className="platform-filter-meta">
                  {countLabel(company.total, "user", "users")}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {!selectedCompany && companies.length > 0 ? (
        <section className="gft-surface card form-section platform-company-directory" aria-label="Companies">
          <div className="form-section-heading">
            <h2>Companies</h2>
          </div>
          <div className="platform-company-directory-list">
            {companies.map((company) => (
              <button
                key={company.slug}
                type="button"
                className="platform-company-directory-item"
                aria-label={`${company.legalName || company.name}, ${countLabel(company.total, "user", "users")}`}
                onClick={() => {
                  setSelectedCompany(company.slug);
                  setTenantSlug(company.slug);
                }}
              >
                <strong>{company.legalName || company.name}</strong>
                {company.name && company.name !== company.legalName ? (
                  <span className="muted">{company.name}</span>
                ) : null}
                <span className="platform-filter-meta">
                  {countLabel(company.total, "user", "users")}
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <FeatureHub
        tiles={featureTiles}
        activeId={activeFeature}
        onSelect={(id) => {
          setActiveFeature(id);
          if (id === "edit-company" && selectedCompany) {
            loadCompanyForEdit(selectedCompany);
          }
        }}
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
        title="Register company"
        onClose={() => setActiveFeature(null)}
        extraWide
      >
        <form className="form-grid register-company-form" onSubmit={onCreateCompany} noValidate>
          <label className="field">
            <span>Company name</span>
            <input
              value={companyLegalName}
              onChange={(event) => setCompanyLegalName(event.target.value)}
              required
              minLength={2}
              autoComplete="organization"
            />
          </label>
          <div className="field">
            <label>
              <span>EIN</span>
              <input
                value={companyEin}
                onChange={(event) => setCompanyEin(formatEin(event.target.value))}
                required
                inputMode="numeric"
                placeholder="XX-XXXXXXX"
                aria-label="EIN"
                aria-describedby="register-ein-hint"
              />
            </label>
            <small id="register-ein-hint" className="field-hint">
              US Employer Identification Number
            </small>
          </div>
          <label className="field form-span">
            <span>Alias / display name</span>
            <input
              value={companyDisplayName}
              onChange={(event) => setCompanyDisplayName(event.target.value)}
              required
              minLength={2}
              autoComplete="organization"
            />
          </label>
          <label className="field">
            <span>Admin name</span>
            <input
              value={companyAdminName}
              onChange={(event) => setCompanyAdminName(event.target.value)}
              required
              minLength={2}
              autoComplete="name"
            />
          </label>
          <label className="field">
            <span>Email</span>
            <input
              type="email"
              value={companyAdminEmail}
              onChange={(event) => setCompanyAdminEmail(event.target.value)}
              autoComplete="username"
            />
          </label>
          <div className="field">
            <label>
              <span>Password</span>
              <input
                type="password"
                value={companyAdminPassword}
                onChange={(event) => setCompanyAdminPassword(event.target.value)}
                placeholder={PASSWORD_HINT}
                autoComplete="new-password"
                aria-label="Password"
                aria-describedby="register-password-hint"
              />
            </label>
            <small id="register-password-hint" className="field-hint">
              {PASSWORD_HINT}
            </small>
          </div>
          <label className="field">
            <span>Confirm password</span>
            <input
              type="password"
              value={companyAdminPasswordConfirm}
              onChange={(event) => setCompanyAdminPasswordConfirm(event.target.value)}
              autoComplete="new-password"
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
          {companyFormErrors.length > 0 && (
            <ul className="error form-span field-errors" role="alert">
              {companyFormErrors.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          )}
          {createCompany.error && (
            <p className="error form-span">{(createCompany.error as Error).message}</p>
          )}
          <div className="form-actions form-span">
            <button type="submit" disabled={createCompany.isPending || !companyLegalName.trim()}>
              {createCompany.isPending ? "Registering…" : "Register company"}
            </button>
          </div>
        </form>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "edit-company"}
        title="Edit company"
        onClose={() => setActiveFeature(null)}
        extraWide
      >
        <form className="form-grid register-company-form" onSubmit={onUpdateCompany} noValidate>
          <label className="field form-span">
            <span>Company</span>
            <select
              value={editCompanyId ? companies.find((row) => row.id === editCompanyId)?.slug ?? "" : ""}
              onChange={(event) => loadCompanyForEdit(event.target.value)}
              required
            >
              <option value="">Select company</option>
              {scopedCompanies.map((company) => (
                <option key={company.id} value={company.slug}>
                  {company.legalName}
                  {company.name !== company.legalName ? ` (${company.name})` : ""}
                  {company.ein ? ` · EIN ${company.ein}` : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Company name</span>
            <input
              value={editCompanyLegalName}
              onChange={(event) => setEditCompanyLegalName(event.target.value)}
              required
              minLength={2}
            />
          </label>
          <label className="field">
            <span>EIN</span>
            <input
              value={editCompanyEin}
              onChange={(event) => setEditCompanyEin(formatEin(event.target.value))}
              required
              inputMode="numeric"
              placeholder="XX-XXXXXXX"
            />
          </label>
          <label className="field form-span">
            <span>Alias / display name</span>
            <input
              value={editCompanyDisplayName}
              onChange={(event) => setEditCompanyDisplayName(event.target.value)}
              required
              minLength={2}
            />
          </label>
          {editCompanyErrors.length > 0 && (
            <ul className="error form-span field-errors" role="alert">
              {editCompanyErrors.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          )}
          {updateCompany.error && (
            <p className="error form-span">{(updateCompany.error as Error).message}</p>
          )}
          <div className="form-actions form-span">
            <button type="submit" disabled={updateCompany.isPending || !editCompanyId}>
              {updateCompany.isPending ? "Saving…" : "Save company"}
            </button>
          </div>
        </form>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "add"}
        title="Add user"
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
              {scopedTenants.map((tenant) => (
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
              aria-describedby="add-user-password-hint"
            />
          </label>
          <small id="add-user-password-hint" className="field-hint form-span">
            {PASSWORD_HINT}
          </small>
          {createPasswordErrors.length > 0 && (
            <ul className="error form-span field-errors" role="alert">
              {createPasswordErrors.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          )}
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
        onClose={() => setActiveFeature(null)}
        extraWide
        panelClassName="is-credentials-sheet"
      >
        <div className="credentials-dialog-stack">
          <div className="credentials-dialog-toolbar">
            <label className="field filter-field">
              <span>Search users</span>
              <input
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder="Search email, name, company, EIN, role, status"
              />
            </label>
            {selectedCompany ? (
              <button
                type="button"
                className="ghost credentials-toolbar-action"
                onClick={() => openCompanyEditor(selectedCompany)}
              >
                Edit company
              </button>
            ) : null}
          </div>
          {credentials.isLoading && <p className="muted">Loading credentials…</p>}
          {credentials.error && <p className="error">{(credentials.error as Error).message}</p>}
          {!credentials.isLoading &&
            renderUserRows(companyAdmins, {
              showCompany: !selectedCompany,
              showEditCompany: !selectedCompany,
            })}
        </div>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "employees"}
        title="Employee list"
        onClose={() => setActiveFeature(null)}
        extraWide
        panelClassName="is-credentials-sheet"
      >
        <div className="credentials-dialog-stack">
          {!credentials.isLoading &&
            renderUserRows(employees, {
              showCompany: !selectedCompany,
              showEditCompany: false,
            })}
        </div>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "edit" && Boolean(editing)}
        title="Edit user"
        onClose={() => {
          setEditing(null);
          setActiveFeature(null);
        }}
        extraWide
      >
      {editing && (
        <section className="credentials-edit-stack">
          <div className="credentials-dialog-toolbar">
            <p className="muted company-identity-summary">
              {(() => {
                const company = companyForSlug(editing.tenant_slug);
                if (!company) return editing.tenant_name;
                return [
                  company.legalName,
                  company.name !== company.legalName ? `Alias: ${company.name}` : null,
                  company.ein ? `EIN ${company.ein}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
              })()}
            </p>
            <button
              type="button"
              className="ghost-ink"
              onClick={() => openCompanyEditor(editing.tenant_slug)}
            >
              Edit company
            </button>
          </div>
          <form className="form-grid register-company-form" onSubmit={onUpdateCredential} noValidate>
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
            <div className="field">
              <label>
                <span>Password</span>
                <input
                  type="password"
                  value={editPassword}
                  onChange={(event) => setEditPassword(event.target.value)}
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
                value={editPasswordConfirm}
                onChange={(event) => setEditPasswordConfirm(event.target.value)}
                autoComplete="new-password"
              />
            </label>
            {editPasswordErrors.length > 0 && (
              <ul className="error form-span field-errors" role="alert">
                {editPasswordErrors.map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>
            )}
            {update.error && <p className="error form-span">{(update.error as Error).message}</p>}
            <div className="button-row form-span">
              <button type="submit" disabled={update.isPending || remove.isPending}>
                {update.isPending ? "Saving…" : "Save changes"}
              </button>
              {editing.status === "INVITED" || editStatus === "INVITED" ? (
                <button
                  type="button"
                  className="ghost"
                  disabled={resendInvite.isPending || update.isPending || remove.isPending}
                  onClick={() => resendInvite.mutate(editing.membership_id)}
                >
                  {resendInvite.isPending ? "Resending…" : "Resend invite"}
                </button>
              ) : null}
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
