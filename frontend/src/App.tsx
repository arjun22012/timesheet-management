import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { useLayoutEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router";
import { z } from "zod";

import { acceptInvitation, submitApplication, type CompanyApplication } from "./api";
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
  useAuth,
} from "./auth";
import { clearAuthSession, getAuthSession, isSessionResetPath } from "./authSession";
import { PASSWORD_HINT, passwordPolicyErrors } from "./passwordPolicy";
import { Field, MultiSearchableSelect, SearchableSelect } from "./formControls";
import { Home } from "./Home";
import { PortalHome } from "./PortalHome";
import { PublicHomeIcon, PublicReturn } from "./PublicReturn";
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
import {
  CompanyExcelTimesheets,
  CompanyInhouseStudents,
  CompanyInvite,
  CompanyPerson,
  TimesheetTabs,
} from "./CompanyPeople";
import { Workforce } from "./Workforce";
import { Staff } from "./Staff";
import { Employee360 } from "./Employee360";
import { Timesheets } from "./Timesheets";
import { ConsultantTimesheets } from "./ConsultantTimesheets";
import { EmployeeTimesheetsGate } from "./ExcelTimesheets";
import { PlatformApplication, PlatformApplications } from "./PlatformApplications";
import { PlatformCompanies } from "./PlatformCompanies";
import { PlatformCredentials } from "./PlatformCredentials";
import { PlatformHome } from "./PlatformHome";
import { PlatformInhouseStudents } from "./PlatformInhouseStudents";
import { PlatformInvite } from "./PlatformInvite";
import { PlatformPerson } from "./PlatformPerson";
import { PlatformTimesheets } from "./PlatformTimesheets";
import { Profile } from "./Profile";
import { Notifications } from "./Notifications";
import { Audit } from "./Audit";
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
      <section className="public-apply">
        <PublicReturn />
        <div className="gft-surface card success" aria-live="polite">
        <h2>Thanks, {submitted.admin_name}</h2>
        <p>
          <strong>{submitted.legal_name}</strong> — reference <code>{submitted.id}</code>.
        </p>
        <p>This application is waiting for operator review. You can sign in after the company is approved.</p>
        </div>
      </section>
    );
  }

  return (
    <section className="public-apply">
      <PublicReturn />
      <div className="page-heading">
        <h1>Apply to GFT Connect</h1>
        <p>
          Applications are reviewed by GFT Connect operators before a company workspace is created.
        </p>
      </div>
      <form className="gft-surface card form-grid" onSubmit={handleSubmit((values) => mutation.mutate(values))}>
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

function InvitationAcceptance() {
  const { token } = useParams();
  const { session } = useAuth();
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (session) {
      clearAuthSession();
    }
  }, [session]);
  const acceptance = useMutation({
    mutationFn: () =>
      acceptInvitation(token!, {
        password,
        display_name: displayName || undefined,
      }),
  });
  return (
    <section className="login-layout invite-accept-layout">
      <PublicReturn />
      <div className="gft-surface card login-form invite-accept-card">
      <h1>Accept invitation</h1>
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
          aria-describedby="invite-password-hint"
        />
      </label>
      <small id="invite-password-hint" className="field-hint">
        {PASSWORD_HINT}
      </small>
      {passwordError && (
        <p className="error" role="alert">
          {passwordError}
        </p>
      )}
      <button
        disabled={!token || acceptance.isPending || acceptance.isSuccess}
        onClick={() => {
          const errors = passwordPolicyErrors(password);
          if (errors.length > 0) {
            setPasswordError(errors.join(" "));
            return;
          }
          setPasswordError(null);
          acceptance.mutate();
        }}
      >
        {acceptance.isSuccess ? "Enrollment complete" : "Accept invitation"}
      </button>
      {acceptance.isSuccess && (
        <p className="success-note">
          You can now <a href="/login">sign in</a>.
        </p>
      )}
      {acceptance.error && <p className="error">{acceptance.error.message}</p>}
      </div>
    </section>
  );
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<PortalHome />} />
      <Route path="/apply" element={<CompanyOnboarding />} />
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
            <PlatformHome />
          </RequireAuth>
        }
      />
      <Route
        path="/platform/companies"
        element={
          <RequireAuth personas={["platform_admin"]}>
            <PlatformCompanies />
          </RequireAuth>
        }
      />
      <Route
        path="/platform/credentials"
        element={
          <RequireAuth personas={["platform_admin"]}>
            <PlatformCredentials />
          </RequireAuth>
        }
      />
      <Route
        path="/platform/applications"
        element={
          <RequireAuth personas={["platform_admin"]}>
            <PlatformApplications />
          </RequireAuth>
        }
      />
      <Route
        path="/platform/applications/:applicationId"
        element={
          <RequireAuth personas={["platform_admin"]}>
            <PlatformApplication />
          </RequireAuth>
        }
      />
      <Route
        path="/platform/invite"
        element={
          <RequireAuth personas={["platform_admin"]}>
            <PlatformInvite />
          </RequireAuth>
        }
      />
      <Route
        path="/platform/timesheets"
        element={
          <RequireAuth personas={["platform_admin"]}>
            <PlatformTimesheets />
          </RequireAuth>
        }
      />
      <Route
        path="/platform/inhouse-students/:membershipId"
        element={
          <RequireAuth personas={["platform_admin"]}>
            <PlatformPerson />
          </RequireAuth>
        }
      />
      <Route
        path="/platform/inhouse-students"
        element={
          <RequireAuth personas={["platform_admin"]}>
            <PlatformInhouseStudents />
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
        path="/inhouse-students"
        element={
          <RequireAuth personas={["company_admin"]} roles={["COMPANY_ADMIN"]}>
            <CompanyInhouseStudents />
          </RequireAuth>
        }
      />
      <Route
        path="/inhouse-students/invite"
        element={
          <RequireAuth personas={["company_admin"]} roles={["COMPANY_ADMIN"]}>
            <CompanyInvite />
          </RequireAuth>
        }
      />
      <Route
        path="/inhouse-students/:membershipId"
        element={
          <RequireAuth personas={["company_admin"]} roles={["COMPANY_ADMIN"]}>
            <CompanyPerson />
          </RequireAuth>
        }
      />
      <Route
        path="/timesheets/inhouse-students"
        element={
          <RequireAuth personas={["company_admin"]} roles={["COMPANY_ADMIN"]}>
            <CompanyExcelTimesheets />
          </RequireAuth>
        }
      />
      <Route
        path="/employees"
        element={
          <RequireAuth
            personas={["company_admin"]}
            roles={["COMPANY_ADMIN", "OPERATIONS_MANAGER", "COMPLIANCE_MANAGER"]}
          >
            <Employee360 />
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
            <TimesheetsRoute />
          </RequireAuth>
        }
      />
      <Route
        path="/profile"
        element={
          <RequireAuth
            personas={[
              "company_admin",
              "employee",
              "timesheet_reviewer",
              "accounts",
              "platform_admin",
            ]}
          >
            <Profile />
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

function TimesheetsRoute() {
  const { session } = useAuth();
  const role = (session?.membershipRole ?? "").toUpperCase();
  const isAdmin = role === "COMPANY_ADMIN" || role === "OPERATIONS_MANAGER";
  const permissionSet = new Set((session?.permissions ?? []).map((item) => item.toLowerCase()));
  const isEmployee =
    session?.persona === "employee" ||
    role === "WORKER" ||
    (permissionSet.has("timesheets.fill") &&
      !permissionSet.has("timesheets.manage") &&
      !isAdmin);
  if (isEmployee) return <EmployeeTimesheetsGate />;
  return (
    <div className="page-stack">
      <TimesheetTabs />
      <Timesheets />
    </div>
  );
}

function isCenteredAuthPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/login" ||
    pathname === "/forgot-password" ||
    pathname.startsWith("/reset-password/") ||
    pathname.startsWith("/invitations/")
  );
}

function App() {
  const { session } = useAuth();
  const location = useLocation();
  const authCentered = isCenteredAuthPath(location.pathname);
  const credentialLink = isSessionResetPath(location.pathname);
  const showPublicHomeIcon = location.pathname !== "/";

  useLayoutEffect(() => {
    if (credentialLink && getAuthSession()) {
      clearAuthSession();
    }
  }, [credentialLink, location.pathname]);

  if (session && !credentialLink) {
    return (
      <StaffChrome>
        <AppRoutes />
      </StaffChrome>
    );
  }

  return (
    <div
      className={[
        "app-shell",
        "is-public-shell",
        authCentered ? "is-auth-shell" : "",
        showPublicHomeIcon ? "has-public-home-icon" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {showPublicHomeIcon ? <PublicHomeIcon /> : null}
      <main className={authCentered ? "auth-main" : undefined}>
        <AppRoutes />
      </main>
      <footer>
        <span>GFT Connect</span>
      </footer>
    </div>
  );
}

export default App;
