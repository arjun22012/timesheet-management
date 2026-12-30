import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";

import { createPlatformTenant, updatePlatformTenant } from "./api";
import { FeatureDialog } from "./FeatureWorkspace";
import { formatEin, isValidEin, PASSWORD_HINT, passwordPolicyErrors } from "./passwordPolicy";
import {
  countLabel,
  lacksActiveAdmin,
  summarizeCompanies,
  useAddressFilters,
  usePlatformCredentials,
  usePlatformPeople,
  usePlatformTenants,
  type CompanySummary,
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
  SearchField,
  StatusBadge,
  type NoticeValue,
} from "./platformUi";

const STATUS_OPTIONS = [
  { value: "ACTIVE", label: "Active" },
  { value: "APPROVED", label: "Not activated" },
  { value: "SUSPENDED", label: "Suspended" },
  { value: "NO_ADMIN", label: "No active admin" },
  { value: "NO_EIN", label: "Missing EIN" },
];

function matchesStatus(company: CompanySummary, status: string): boolean {
  if (!status) return true;
  if (status === "NO_ADMIN") return lacksActiveAdmin(company);
  if (status === "NO_EIN") return !company.ein;
  return company.status === status;
}

type DialogProps = { onClose: () => void; onDone: (notice: NoticeValue) => void };

function RegisterCompany({ onClose, onDone }: DialogProps) {
  const queryClient = useQueryClient();
  const [legalName, setLegalName] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [ein, setEin] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [sendInvite, setSendInvite] = useState(true);
  const [errors, setErrors] = useState<string[]>([]);

  const create = useMutation({
    mutationFn: () =>
      createPlatformTenant({
        legal_name: legalName.trim(),
        display_name: displayName.trim(),
        ein: formatEin(ein),
        admin_email: adminEmail.trim() || undefined,
        admin_display_name: adminName.trim(),
        admin_password: password.trim() || undefined,
        send_invite: sendInvite && !password.trim(),
      }),
    onSuccess: ({ tenant, credential }) => {
      void queryClient.invalidateQueries({ queryKey: ["platform-tenants"] });
      void queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
      const name = tenant.display_name;
      if (!credential) {
        onDone({ tone: "success", text: `Registered company ${name}.` });
      } else if (credential.email_sent) {
        onDone({
          tone: "success",
          text: `Created ${name}; invitation sent to ${credential.email}.`,
        });
      } else if (credential.invite_url) {
        onDone({
          tone: "success",
          text: `Created ${name}. Share this enrollment link with ${credential.email}.`,
          link: credential.invite_url,
        });
      } else {
        onDone({
          tone: "success",
          text: `Created ${name} with admin ${credential.email} (${credential.status}).`,
        });
      }
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const found: string[] = [];
    if (legalName.trim().length < 2) found.push("Enter the company name.");
    if (displayName.trim().length < 2) found.push("Enter the display name.");
    if (!isValidEin(ein)) found.push("Enter EIN as XX-XXXXXXX.");
    if (adminName.trim().length < 2) found.push("Enter the admin name.");
    if (password.trim()) {
      found.push(...passwordPolicyErrors(password.trim()));
      if (password.trim() !== passwordConfirm.trim()) {
        found.push("Password and confirm password must match.");
      }
    } else if (passwordConfirm.trim()) {
      found.push("Enter the password before confirming it.");
    }
    setErrors(found);
    if (found.length === 0) create.mutate();
  }

  return (
    <FeatureDialog open title="Register company" onClose={onClose} extraWide>
      <form className="form-grid register-company-form" onSubmit={submit} noValidate>
        <label className="field">
          <span>Company name</span>
          <input
            value={legalName}
            onChange={(event) => setLegalName(event.target.value)}
            required
            minLength={2}
            autoComplete="organization"
          />
        </label>
        <div className="field">
          <label>
            <span>EIN</span>
            <input
              value={ein}
              onChange={(event) => setEin(formatEin(event.target.value))}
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
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            required
            minLength={2}
            autoComplete="organization"
          />
        </label>
        <label className="field">
          <span>Admin name</span>
          <input
            value={adminName}
            onChange={(event) => setAdminName(event.target.value)}
            required
            minLength={2}
            autoComplete="name"
          />
        </label>
        <label className="field">
          <span>Email</span>
          <input
            type="email"
            value={adminEmail}
            onChange={(event) => setAdminEmail(event.target.value)}
            autoComplete="username"
          />
        </label>
        <div className="field">
          <label>
            <span>Password</span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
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
            value={passwordConfirm}
            onChange={(event) => setPasswordConfirm(event.target.value)}
            autoComplete="new-password"
          />
        </label>
        <label className="checkbox form-span">
          <input
            type="checkbox"
            checked={sendInvite}
            onChange={(event) => setSendInvite(event.target.checked)}
            disabled={Boolean(password.trim()) || !adminEmail.trim()}
          />
          <span>Send enrollment email when admin email is set without a password</span>
        </label>
        <FormErrors errors={errors} />
        {create.error && (
          <p className="error form-span" role="alert">
            {create.error.message}
          </p>
        )}
        <div className="form-actions form-span">
          <button type="submit" disabled={create.isPending || !legalName.trim()}>
            {create.isPending ? "Registering…" : "Register company"}
          </button>
        </div>
      </form>
    </FeatureDialog>
  );
}

function EditCompany({ company, onClose, onDone }: DialogProps & { company: CompanySummary }) {
  const queryClient = useQueryClient();
  const [legalName, setLegalName] = useState(company.legalName);
  const [displayName, setDisplayName] = useState(company.name);
  const [ein, setEin] = useState(company.ein ?? "");
  const [errors, setErrors] = useState<string[]>([]);

  const update = useMutation({
    mutationFn: () =>
      updatePlatformTenant(company.id, {
        legal_name: legalName.trim(),
        display_name: displayName.trim(),
        ein: formatEin(ein),
      }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["platform-tenants"] });
      void queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
      onDone({ tone: "success", text: `Updated ${result.display_name}.` });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const found: string[] = [];
    if (legalName.trim().length < 2) found.push("Enter the company name.");
    if (displayName.trim().length < 2) found.push("Enter the display name.");
    if (!isValidEin(ein)) found.push("Enter EIN as XX-XXXXXXX.");
    setErrors(found);
    if (found.length === 0) update.mutate();
  }

  return (
    <FeatureDialog open title="Edit company" description={company.legalName} onClose={onClose} wide>
      <form className="form-grid" onSubmit={submit} noValidate>
        <label className="field">
          <span>Company name</span>
          <input
            value={legalName}
            onChange={(event) => setLegalName(event.target.value)}
            required
            minLength={2}
          />
        </label>
        <label className="field">
          <span>EIN</span>
          <input
            value={ein}
            onChange={(event) => setEin(formatEin(event.target.value))}
            required
            inputMode="numeric"
            placeholder="XX-XXXXXXX"
          />
        </label>
        <label className="field form-span">
          <span>Alias / display name</span>
          <input
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            required
            minLength={2}
          />
        </label>
        <FormErrors errors={errors} />
        {update.error && (
          <p className="error form-span" role="alert">
            {update.error.message}
          </p>
        )}
        <div className="form-actions form-span">
          <button type="submit" disabled={update.isPending}>
            {update.isPending ? "Saving…" : "Save company"}
          </button>
        </div>
      </form>
    </FeatureDialog>
  );
}

function CompanyCard({
  company,
  counted,
  people,
  onEdit,
}: {
  company: CompanySummary;
  /** False until the sign-ins load, so a missing number is never shown as zero. */
  counted: boolean;
  people: number | undefined;
  onEdit: () => void;
}) {
  const count = (value: number) => (counted ? value : "—");
  return (
    <li className="gft-surface platform-company">
      <div className="platform-company-head">
        <h2>{company.legalName}</h2>
        <StatusBadge status={company.status} />
      </div>
      <p className="muted">
        {company.name !== company.legalName && <>Alias: {company.name} · </>}
        {company.ein ? `EIN ${company.ein}` : "EIN missing"}
      </p>
      <dl className="platform-company-counts">
        <div>
          <dt>Admins</dt>
          <dd>{count(company.admins)}</dd>
        </div>
        <div>
          <dt>Active</dt>
          <dd>{count(company.active)}</dd>
        </div>
        <div>
          <dt>Invited</dt>
          <dd>{count(company.invited)}</dd>
        </div>
        <div>
          <dt>Blocked</dt>
          <dd>{count(company.blocked)}</dd>
        </div>
      </dl>
      {counted && lacksActiveAdmin(company) && (
        <p className="platform-warning">No active admin</p>
      )}
      <div className="platform-company-links">
        <Link
          to={`/platform/credentials?company=${company.slug}`}
          aria-label={`Sign-ins of ${company.legalName}`}
        >
          Sign-ins{counted ? ` (${company.total})` : ""}
        </Link>
        <Link
          to={`/platform/inhouse-students?company=${company.slug}`}
          aria-label={`Inhouse and students of ${company.legalName}`}
        >
          Inhouse and students{people === undefined ? "" : ` (${people})`}
        </Link>
        <button
          type="button"
          className="ghost-ink"
          aria-label={`Edit company ${company.legalName}`}
          onClick={onEdit}
        >
          Edit company
        </button>
      </div>
    </li>
  );
}

export function PlatformCompanies() {
  const filters = useAddressFilters();
  const tenants = usePlatformTenants();
  const credentials = usePlatformCredentials();
  const people = usePlatformPeople();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<CompanySummary | null>(null);
  const [notice, setNotice] = useState<NoticeValue | null>(null);

  const status = filters.get("status");
  const only = filters.get("company");
  const query = search.trim().toLowerCase();
  const companies = summarizeCompanies(tenants.data ?? [], credentials.data ?? []);
  const shown = companies.filter(
    (company) =>
      (!only || company.slug === only) &&
      matchesStatus(company, status) &&
      [company.legalName, company.name, company.ein ?? ""].some((text) =>
        text.toLowerCase().includes(query),
      ),
  );
  const waitsForAdmins = status === "NO_ADMIN" && credentials.isPending;
  const closeRegister = () => filters.set({ new: "" });

  return (
    <section className="page-stack platform-page">
      <PageHeader
        icon="/platform/companies"
        title="Companies"
        description="Register a company, change its details, or open its people."
      >
        <button
          type="button"
          onClick={() => {
            setNotice(null);
            filters.set({ new: "1" });
          }}
        >
          Register company
        </button>
      </PageHeader>
      <Notice notice={notice} />
      <FilterBar
        count={tenants.isSuccess ? countLabel(shown.length, "company", "companies") : undefined}
        onClear={
          status || only || search
            ? () => {
                setSearch("");
                filters.set({ status: "", company: "" });
              }
            : undefined
        }
      >
        <SearchField
          label="Search companies"
          placeholder="Name, alias or EIN"
          value={search}
          onChange={setSearch}
        />
        <FilterSelect
          label="Company"
          all="All companies"
          value={only}
          options={companies.map(({ slug, legalName }) => ({ value: slug, label: legalName }))}
          onChange={(company) => filters.set({ company })}
        />
        <FilterSelect
          label="Status"
          all="Any status"
          value={status}
          options={STATUS_OPTIONS}
          onChange={(value) => filters.set({ status: value })}
        />
      </FilterBar>
      {(tenants.isPending || waitsForAdmins) && <Loading>Loading companies…</Loading>}
      {tenants.error && <LoadError error={tenants.error} onRetry={() => void tenants.refetch()} />}
      {credentials.error && (
        <LoadError error={credentials.error} onRetry={() => void credentials.refetch()} />
      )}
      {tenants.isSuccess && !waitsForAdmins && shown.length === 0 && (
        <EmptyState>
          <p>
            {companies.length === 0
              ? "No companies yet. Select Register company to add the first one."
              : "No company matches these filters."}
          </p>
        </EmptyState>
      )}
      {!waitsForAdmins && shown.length > 0 && (
        <ul className="platform-companies">
          {shown.map((company) => (
            <CompanyCard
              key={company.id}
              company={company}
              counted={credentials.isSuccess}
              people={
                people.data?.filter(
                  (row) => row.tenant_slug === company.slug && row.workforce_type === "STUDENT",
                ).length
              }
              onEdit={() => {
                setNotice(null);
                setEditing(company);
              }}
            />
          ))}
        </ul>
      )}
      {filters.get("new") && (
        <RegisterCompany
          onClose={closeRegister}
          onDone={(result) => {
            closeRegister();
            setNotice(result);
          }}
        />
      )}
      {editing && (
        <EditCompany
          key={editing.id}
          company={editing}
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
