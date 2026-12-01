import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { NavLink, Navigate, Route, Routes, useParams } from "react-router";
import { z } from "zod";

import {
  activateTenant,
  acceptInvitation,
  decideApplication,
  listApplications,
  submitApplication,
  type CompanyApplication,
} from "./api";
import {
  AccountsLogin,
  CompanyLogin,
  EmployeeLogin,
  ForgotPasswordPage,
  LoginHub,
  PlatformLogin,
  RequireAuth,
  ResetPasswordPage,
  ReviewerLogin,
  SessionBadge,
  navItemsForSession,
  useAuth,
} from "./auth";
import { Field, MultiSearchableSelect, SearchableSelect } from "./formControls";
import { Home } from "./Home";
import {
  COUNTRY_OPTIONS,
  CURRENCY_OPTIONS,
  LOCALE_OPTIONS,
  TIMEZONE_OPTIONS,
  US_STATE_OPTIONS,
} from "./localeOptions";
import {
  ClientsPage,
  ImplementationsPage,
  MappingPage,
  VendorsPage,
} from "./Operations";
import { DocumentRepository, DocumentSettings, DocumentUpload } from "./Documents";
import { Accounts } from "./Accounts";
import { Workforce } from "./Workforce";
import { Staff } from "./Staff";
import { Timesheets } from "./Timesheets";
import { Notifications } from "./Notifications";
import { Audit } from "./Audit";
import { PlatformCredentials } from "./PlatformCredentials";
import { StaffChrome } from "./StaffChrome";

const countryCode = z.string().regex(/^[A-Za-z]{2}$/, "Use a two-letter country code");

const einSchema = z
  .string()
  .trim()
  .transform((value) => {
    const digits = value.replace(/\D/g, "");
    if (digits.length === 9) return `${digits.slice(0, 2)}-${digits.slice(2)}`;
    return value;
  })
  .refine((value) => /^\d{2}-\d{7}$/.test(value), "Enter EIN as XX-XXXXXXX");

const applicationSchema = z
  .object({
    legal_name: z.string().trim().min(2, "Enter the registered legal name").max(200),
    trading_name: z.string().trim().max(200).optional(),
    registration_number: z.string().trim().min(2, "Enter the EIN").max(100),
    jurisdiction: countryCode,
    admin_name: z.string().trim().min(2, "Enter the primary admin name").max(160),
    admin_email: z.email("Enter a valid email"),
    address_line1: z.string().trim().min(3, "Enter the registered address").max(200),
    city: z.string().trim().min(2, "Enter the city").max(120),
    region: z.string().trim().max(120).optional(),
    postal_code: z.string().trim().min(2, "Enter the ZIP code").max(30),
    country: countryCode,
    timezone: z.string().min(3),
    locale: z.string().regex(/^[a-z]{2}(?:-[A-Z]{2})?$/, "Use a locale such as en-US"),
    currency: z.string().regex(/^[A-Za-z]{3}$/, "Use a three-letter currency code"),
    operating_countries: z
      .array(countryCode)
      .min(1, "Add at least one operating country")
      .max(20),
    terms_version: z.literal("2026-01"),
    accept_terms: z.literal(true, { error: "You must accept the terms and privacy notice" }),
  })
  .superRefine((values, context) => {
    const us = values.jurisdiction.toUpperCase() === "US" || values.country.toUpperCase() === "US";
    if (us) {
      const ein = einSchema.safeParse(values.registration_number);
      if (!ein.success) {
        context.addIssue({
          code: "custom",
          path: ["registration_number"],
          message: "Enter EIN as XX-XXXXXXX",
        });
      }
      if (!values.region || !/^[A-Za-z]{2}$/.test(values.region)) {
        context.addIssue({
          code: "custom",
          path: ["region"],
          message: "Select a US state",
        });
      }
    }
  });

type ApplicationForm = z.infer<typeof applicationSchema>;

function CompanyOnboarding() {
  const [submitted, setSubmitted] = useState<CompanyApplication | null>(null);
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<ApplicationForm>({
    resolver: zodResolver(applicationSchema),
    defaultValues: {
      jurisdiction: "US",
      country: "US",
      region: "NY",
      timezone: "America/New_York",
      locale: "en-US",
      currency: "USD",
      operating_countries: ["US"],
      terms_version: "2026-01",
    },
  });
  const mutation = useMutation({
    mutationFn: (values: ApplicationForm) => {
      const digits = values.registration_number.replace(/\D/g, "");
      const registration_number =
        digits.length === 9 ? `${digits.slice(0, 2)}-${digits.slice(2)}` : values.registration_number;
      return submitApplication({
        ...values,
        registration_number,
        region: values.region?.toUpperCase() || undefined,
        operating_countries: values.operating_countries.map((code) => code.toUpperCase()),
      });
    },
    onSuccess: setSubmitted,
  });

  if (submitted) {
    return (
      <section className="card success" aria-live="polite">
        <p className="eyebrow">Application received</p>
        <h2>Thanks, {submitted.admin_name}</h2>
        <p>
          <strong>{submitted.legal_name}</strong> is now waiting for platform review. Your reference is{" "}
          <code>{submitted.id}</code>.
        </p>
      </section>
    );
  }

  return (
    <section>
      <div className="page-heading">
        <p className="eyebrow">Company enrollment</p>
        <h1>Apply to GFT Connect</h1>
        <p>
          Submit verified company details. The GFT Connect super admin reviews applications and
          activates your isolated workspace.
        </p>
      </div>
      <form className="card form-grid" onSubmit={handleSubmit((values) => mutation.mutate(values))}>
        <h2>Company identity</h2>
        <Field label="Legal company name" error={errors.legal_name?.message}>
          <input {...register("legal_name")} aria-label="Legal company name" autoComplete="organization" />
        </Field>
        <Field label="Trading name (optional)" error={errors.trading_name?.message}>
          <input {...register("trading_name")} aria-label="Trading name (optional)" />
        </Field>
        <Field label="EIN" error={errors.registration_number?.message}>
          <input
            {...register("registration_number")}
            aria-label="EIN"
            placeholder="XX-XXXXXXX"
            inputMode="numeric"
          />
        </Field>
        <Field label="Jurisdiction" error={errors.jurisdiction?.message}>
          <Controller
            name="jurisdiction"
            control={control}
            render={({ field }) => (
              <SearchableSelect
                label="Jurisdiction"
                options={COUNTRY_OPTIONS}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                name={field.name}
                placeholder="Select jurisdiction…"
              />
            )}
          />
        </Field>

        <h2>Primary administrator</h2>
        <Field label="Full name" error={errors.admin_name?.message}>
          <input {...register("admin_name")} aria-label="Full name" autoComplete="name" />
        </Field>
        <Field label="Work email" error={errors.admin_email?.message}>
          <input {...register("admin_email")} aria-label="Work email" type="email" autoComplete="email" />
        </Field>

        <h2>Registered address</h2>
        <Field label="Address" error={errors.address_line1?.message}>
          <input {...register("address_line1")} aria-label="Address" autoComplete="street-address" />
        </Field>
        <Field label="City" error={errors.city?.message}>
          <input {...register("city")} aria-label="City" autoComplete="address-level2" />
        </Field>
        <Field label="State" error={errors.region?.message}>
          <Controller
            name="region"
            control={control}
            render={({ field }) => (
              <SearchableSelect
                label="State"
                options={US_STATE_OPTIONS}
                value={field.value ?? ""}
                onChange={field.onChange}
                onBlur={field.onBlur}
                name={field.name}
                placeholder="Select state…"
              />
            )}
          />
        </Field>
        <Field label="ZIP code" error={errors.postal_code?.message}>
          <input {...register("postal_code")} aria-label="ZIP code" autoComplete="postal-code" />
        </Field>
        <Field label="Country" error={errors.country?.message}>
          <Controller
            name="country"
            control={control}
            render={({ field }) => (
              <SearchableSelect
                label="Country"
                options={COUNTRY_OPTIONS}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                name={field.name}
                placeholder="Select country…"
              />
            )}
          />
        </Field>

        <h2>Workspace defaults</h2>
        <Field label="IANA timezone" error={errors.timezone?.message}>
          <Controller
            name="timezone"
            control={control}
            render={({ field }) => (
              <SearchableSelect
                label="IANA timezone"
                options={TIMEZONE_OPTIONS}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                name={field.name}
                placeholder="Select timezone…"
              />
            )}
          />
        </Field>
        <Field label="Locale" error={errors.locale?.message}>
          <Controller
            name="locale"
            control={control}
            render={({ field }) => (
              <SearchableSelect
                label="Locale"
                options={LOCALE_OPTIONS}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                name={field.name}
                placeholder="Select locale…"
              />
            )}
          />
        </Field>
        <Field label="Currency" error={errors.currency?.message}>
          <Controller
            name="currency"
            control={control}
            render={({ field }) => (
              <SearchableSelect
                label="Currency"
                options={CURRENCY_OPTIONS}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                name={field.name}
                placeholder="Select currency…"
              />
            )}
          />
        </Field>
        <Field label="Operating countries" error={errors.operating_countries?.message}>
          <Controller
            name="operating_countries"
            control={control}
            render={({ field }) => (
              <MultiSearchableSelect
                label="Operating countries"
                options={COUNTRY_OPTIONS}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                name={field.name}
                placeholder="Search and select countries…"
              />
            )}
          />
        </Field>

        <input type="hidden" {...register("terms_version")} />
        <label className="checkbox">
          <input type="checkbox" {...register("accept_terms")} />
          <span>I accept the version 2026-01 terms and privacy notice.</span>
        </label>
        {errors.accept_terms && <small role="alert">{errors.accept_terms.message}</small>}
        {mutation.error && <p className="error" role="alert">{mutation.error.message}</p>}
        <button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Submitting…" : "Submit for review"}
        </button>
      </form>
    </section>
  );
}

function ApplicationCard({ application }: { application: CompanyApplication }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [invitePreview, setInvitePreview] = useState<string | null>(null);
  const [tenantStatusOverride, setTenantStatusOverride] = useState(application.tenant_status ?? null);
  const decision = useMutation({
    mutationFn: (action: "approve" | "reject") =>
      decideApplication(application.id, action, reason),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["platform", "applications"] }),
  });
  const activation = useMutation({
    mutationFn: (tenantId: string) => activateTenant(tenantId),
    onSuccess: (result) => {
      setTenantStatusOverride(result.tenant.status);
      setInvitePreview(result.invitation_preview ?? null);
      queryClient.setQueryData<CompanyApplication[]>(["platform", "applications"], (prior) =>
        (prior ?? []).map((entry) =>
          entry.id === application.id
            ? { ...entry, tenant_status: result.tenant.status }
            : entry,
        ),
      );
      void queryClient.invalidateQueries({ queryKey: ["platform", "applications"] });
    },
  });

  const tenantStatus =
    tenantStatusOverride === "ACTIVE" || application.tenant_status === "ACTIVE"
      ? "ACTIVE"
      : (tenantStatusOverride ?? application.tenant_status ?? null);
  const isTenantActive = tenantStatus === "ACTIVE";
  const displayStatus = isTenantActive ? "ACTIVE" : application.status;
  const canActivate =
    application.status === "APPROVED" && Boolean(application.tenant_id) && !isTenantActive;

  return (
    <article className="application">
      <div>
        <span className={`badge ${displayStatus.toLowerCase()}`}>{displayStatus}</span>
        <h3>{application.trading_name || application.legal_name}</h3>
        <p>{application.legal_name} · {application.jurisdiction}</p>
        <p>{application.admin_name} · {application.admin_email}</p>
      </div>
      {application.status === "SUBMITTED" && (
        <div className="review-actions">
          <label>
            Decision reason
            <textarea value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <div className="button-row">
            <button disabled={reason.trim().length < 3 || decision.isPending} onClick={() => decision.mutate("approve")}>
              Approve
            </button>
            <button className="secondary" disabled={reason.trim().length < 3 || decision.isPending} onClick={() => decision.mutate("reject")}>
              Reject
            </button>
          </div>
        </div>
      )}
      {canActivate && (
        <button disabled={activation.isPending} onClick={() => activation.mutate(application.tenant_id!)}>
          {activation.isPending ? "Activating…" : "Activate and send invite"}
        </button>
      )}
      {isTenantActive && (
        <p className="success-note">
          Activated
          {invitePreview ? <> · Local email: {invitePreview}</> : null}
        </p>
      )}
      {(decision.error || activation.error) && (
        <p className="error" role="alert">{(decision.error || activation.error)?.message}</p>
      )}
    </article>
  );
}

function PlatformAdmin() {
  const [tab, setTab] = useState<"applications" | "credentials">("credentials");
  const applications = useQuery({
    queryKey: ["platform", "applications"],
    queryFn: listApplications,
  });
  return (
    <section className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Platform administration</p>
        <h1>User credentials</h1>
        <p>
          Manage logins across tenants — name, email, password, and block/activate. Company
          enrollment stays available; company ops data does not.
        </p>
      </div>
      <nav className="section-nav" aria-label="Platform sections">
        <button
          type="button"
          className={tab === "credentials" ? "active" : ""}
          aria-pressed={tab === "credentials"}
          onClick={() => setTab("credentials")}
        >
          Credentials
        </button>
        <button
          type="button"
          className={tab === "applications" ? "active" : ""}
          aria-pressed={tab === "applications"}
          onClick={() => setTab("applications")}
        >
          Company applications
        </button>
      </nav>
      {tab === "credentials" ? (
        <PlatformCredentials />
      ) : (
        <div className="card form-section">
          <div className="form-section-heading">
            <h2>Company applications</h2>
            <p className="muted">
              Approve enrollment and activate the first administrator. No tenant ops browsing.
            </p>
          </div>
          {applications.isLoading && <p className="muted">Loading applications…</p>}
          {applications.error && (
            <p className="error" role="alert">
              {applications.error.message}
            </p>
          )}
          {applications.data?.length === 0 && <p className="muted">No applications have been submitted.</p>}
          {Boolean(applications.data?.length) && (
            <div className="application-queue">
              {applications.data?.map((application) => (
                <ApplicationCard key={application.id} application={application} />
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function InvitationAcceptance() {
  const { token } = useParams();
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const acceptance = useMutation({
    mutationFn: () =>
      acceptInvitation(token!, {
        password,
        display_name: displayName || undefined,
      }),
  });
  return (
    <section className="card login-form">
      <p className="eyebrow">Secure invitation</p>
      <h1>Enroll in GFT Connect</h1>
      <p>Set your password to activate membership. You will sign in with this email afterward.</p>
      <label className="field">
        <span className="field-label">Display name</span>
        <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">Choose a password</span>
        <input
          type="password"
          minLength={8}
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
      <button
        disabled={!token || password.length < 8 || acceptance.isPending || acceptance.isSuccess}
        onClick={() => acceptance.mutate()}
      >
        {acceptance.isSuccess ? "Enrollment complete" : "Accept invitation"}
      </button>
      {acceptance.isSuccess && (
        <p className="success-note">
          You can now <a href="/login">sign in</a>.
        </p>
      )}
      {acceptance.error && <p className="error">{acceptance.error.message}</p>}
    </section>
  );
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<CompanyOnboarding />} />
      <Route path="/login" element={<LoginHub />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
      <Route path="/login/platform" element={<PlatformLogin />} />
      <Route path="/login/company" element={<CompanyLogin />} />
      <Route path="/login/employee" element={<EmployeeLogin />} />
      <Route path="/login/reviewer" element={<ReviewerLogin />} />
      <Route path="/login/accounts" element={<AccountsLogin />} />
      <Route
        path="/home"
        element={
          <RequireAuth
            personas={["company_admin", "employee", "timesheet_reviewer", "accounts"]}
          >
            <Home />
          </RequireAuth>
        }
      />
      <Route
        path="/platform"
        element={
          <RequireAuth personas={["platform_admin"]}>
            <PlatformAdmin />
          </RequireAuth>
        }
      />
      <Route
        path="/staff"
        element={
          <RequireAuth personas={["company_admin"]} roles={["COMPANY_ADMIN"]}>
            <Staff />
          </RequireAuth>
        }
      />
      <Route
        path="/operations"
        element={
          <RequireAuth
            personas={["company_admin"]}
            roles={["COMPANY_ADMIN", "OPERATIONS_MANAGER"]}
          >
            <Navigate to="/operations/clients" replace />
          </RequireAuth>
        }
      />
      <Route
        path="/operations/clients"
        element={
          <RequireAuth
            personas={["company_admin"]}
            roles={["COMPANY_ADMIN", "OPERATIONS_MANAGER"]}
          >
            <ClientsPage />
          </RequireAuth>
        }
      />
      <Route
        path="/operations/vendors"
        element={
          <RequireAuth
            personas={["company_admin"]}
            roles={["COMPANY_ADMIN", "OPERATIONS_MANAGER"]}
          >
            <VendorsPage />
          </RequireAuth>
        }
      />
      <Route
        path="/operations/implementations"
        element={
          <RequireAuth
            personas={["company_admin"]}
            roles={["COMPANY_ADMIN", "OPERATIONS_MANAGER"]}
          >
            <ImplementationsPage />
          </RequireAuth>
        }
      />
      <Route
        path="/operations/mapping"
        element={
          <RequireAuth
            personas={["company_admin"]}
            roles={["COMPANY_ADMIN", "OPERATIONS_MANAGER"]}
          >
            <MappingPage />
          </RequireAuth>
        }
      />
      <Route
        path="/operations/*"
        element={
          <RequireAuth
            personas={["company_admin"]}
            roles={["COMPANY_ADMIN", "OPERATIONS_MANAGER"]}
          >
            <Navigate to="/operations/clients" replace />
          </RequireAuth>
        }
      />
      <Route
        path="/workforce/*"
        element={
          <RequireAuth
            personas={["company_admin"]}
            roles={["COMPANY_ADMIN", "OPERATIONS_MANAGER", "COMPLIANCE_MANAGER"]}
          >
            <Workforce />
          </RequireAuth>
        }
      />
      <Route
        path="/documents/upload"
        element={
          <RequireAuth
            personas={["company_admin"]}
            roles={["COMPANY_ADMIN", "OPERATIONS_MANAGER", "COMPLIANCE_MANAGER"]}
          >
            <DocumentUpload />
          </RequireAuth>
        }
      />
      <Route
        path="/documents/settings"
        element={
          <RequireAuth
            personas={["company_admin"]}
            roles={["COMPANY_ADMIN", "OPERATIONS_MANAGER", "COMPLIANCE_MANAGER"]}
          >
            <DocumentSettings />
          </RequireAuth>
        }
      />
      <Route
        path="/documents"
        element={
          <RequireAuth
            personas={["company_admin"]}
            roles={["COMPANY_ADMIN", "OPERATIONS_MANAGER", "COMPLIANCE_MANAGER"]}
          >
            <DocumentRepository />
          </RequireAuth>
        }
      />
      <Route
        path="/timesheets"
        element={
          <RequireAuth
            personas={["company_admin", "employee", "timesheet_reviewer"]}
            roles={[
              "COMPANY_ADMIN",
              "OPERATIONS_MANAGER",
              "WORKER",
              "CLIENT_REVIEWER",
              "TIMESHEET_APPROVER",
            ]}
          >
            <Timesheets />
          </RequireAuth>
        }
      />
      <Route
        path="/accounts/*"
        element={
          <RequireAuth
            personas={["company_admin", "accounts"]}
            roles={["COMPANY_ADMIN", "FINANCE_MANAGER"]}
          >
            <Accounts />
          </RequireAuth>
        }
      />
      <Route
        path="/notifications"
        element={
          <RequireAuth
            personas={["company_admin", "employee", "timesheet_reviewer", "accounts"]}
          >
            <Notifications />
          </RequireAuth>
        }
      />
      <Route
        path="/audit"
        element={
          <RequireAuth
            personas={["company_admin"]}
            roles={["COMPANY_ADMIN", "COMPLIANCE_MANAGER"]}
          >
            <Audit />
          </RequireAuth>
        }
      />
      <Route path="/invitations/:token" element={<InvitationAcceptance />} />
    </Routes>
  );
}

function App() {
  const { session } = useAuth();
  const navItems = navItemsForSession(session);

  if (session) {
    return (
      <StaffChrome>
        <AppRoutes />
      </StaffChrome>
    );
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-brand-block">
          <NavLink to="/" className="brand">
            GFT <span>Connect</span>
          </NavLink>
          <p className="brand-tagline">Workforce operations platform</p>
        </div>
        <nav aria-label="Primary" className="primary-nav">
          {navItems.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.to === "/home"}>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <SessionBadge />
      </header>
      <main>
        <AppRoutes />
      </main>
      <footer>
        <span>GFT Connect</span>
        <span>Tenant isolation · Audit trail · Controlled enrollment</span>
      </footer>
    </div>
  );
}

export default App;
