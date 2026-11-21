import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { NavLink, Route, Routes, useParams } from "react-router";
import { z } from "zod";

import {
  activateTenant,
  acceptInvitation,
  decideApplication,
  listApplications,
  submitApplication,
  type CompanyApplication,
} from "./api";
import { Operations } from "./Operations";
import { Documents } from "./Documents";
import { Accounts } from "./Accounts";
import { Workforce } from "./Workforce";
import { Timesheets } from "./Timesheets";

const applicationSchema = z.object({
  legal_name: z.string().trim().min(2, "Enter the registered legal name").max(200),
  trading_name: z.string().trim().max(200).optional(),
  registration_number: z.string().trim().min(2, "Enter the registration number").max(100),
  jurisdiction: z.string().regex(/^[A-Za-z]{2}$/, "Use a two-letter country code"),
  admin_name: z.string().trim().min(2, "Enter the primary admin name").max(160),
  admin_email: z.email("Enter a valid email"),
  address_line1: z.string().trim().min(3, "Enter the registered address").max(200),
  city: z.string().trim().min(2, "Enter the city").max(120),
  postal_code: z.string().trim().min(2, "Enter the postal code").max(30),
  country: z.string().regex(/^[A-Za-z]{2}$/, "Use a two-letter country code"),
  timezone: z.string().min(3),
  locale: z.string().regex(/^[a-z]{2}(?:-[A-Z]{2})?$/, "Use a locale such as en-GB"),
  currency: z.string().regex(/^[A-Za-z]{3}$/, "Use a three-letter currency code"),
  operating_countries_text: z.string().min(2, "Add at least one country code"),
  terms_version: z.literal("2026-01"),
  accept_terms: z.literal(true, { error: "You must accept the terms and privacy notice" }),
});

type ApplicationForm = z.infer<typeof applicationSchema>;

function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {error && <small role="alert">{error}</small>}
    </label>
  );
}

function CompanyOnboarding() {
  const [submitted, setSubmitted] = useState<CompanyApplication | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ApplicationForm>({
    resolver: zodResolver(applicationSchema),
    defaultValues: {
      jurisdiction: "GB",
      country: "GB",
      timezone: "Europe/London",
      locale: "en-GB",
      currency: "GBP",
      operating_countries_text: "GB",
      terms_version: "2026-01",
    },
  });
  const mutation = useMutation({
    mutationFn: (values: ApplicationForm) =>
      submitApplication({
        ...values,
        operating_countries: values.operating_countries_text
          .split(",")
          .map((country) => country.trim().toUpperCase())
          .filter(Boolean),
        operating_countries_text: undefined,
      }),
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
        <p className="eyebrow">Company onboarding</p>
        <h1>Build your workforce workspace</h1>
        <p>Submit verified company details for platform review and secure tenant activation.</p>
      </div>
      <form className="card form-grid" onSubmit={handleSubmit((values) => mutation.mutate(values))}>
        <h2>Company identity</h2>
        <Field label="Legal company name" error={errors.legal_name?.message}>
          <input {...register("legal_name")} autoComplete="organization" />
        </Field>
        <Field label="Trading name (optional)" error={errors.trading_name?.message}>
          <input {...register("trading_name")} />
        </Field>
        <Field label="Registration number" error={errors.registration_number?.message}>
          <input {...register("registration_number")} />
        </Field>
        <Field label="Jurisdiction" error={errors.jurisdiction?.message}>
          <input {...register("jurisdiction")} maxLength={2} />
        </Field>

        <h2>Primary administrator</h2>
        <Field label="Full name" error={errors.admin_name?.message}>
          <input {...register("admin_name")} autoComplete="name" />
        </Field>
        <Field label="Work email" error={errors.admin_email?.message}>
          <input {...register("admin_email")} type="email" autoComplete="email" />
        </Field>

        <h2>Registered address</h2>
        <Field label="Address" error={errors.address_line1?.message}>
          <input {...register("address_line1")} autoComplete="street-address" />
        </Field>
        <Field label="City" error={errors.city?.message}>
          <input {...register("city")} autoComplete="address-level2" />
        </Field>
        <Field label="Postal code" error={errors.postal_code?.message}>
          <input {...register("postal_code")} autoComplete="postal-code" />
        </Field>
        <Field label="Country" error={errors.country?.message}>
          <input {...register("country")} maxLength={2} autoComplete="country" />
        </Field>

        <h2>Workspace defaults</h2>
        <Field label="IANA timezone" error={errors.timezone?.message}>
          <input {...register("timezone")} />
        </Field>
        <Field label="Locale" error={errors.locale?.message}>
          <input {...register("locale")} />
        </Field>
        <Field label="Currency" error={errors.currency?.message}>
          <input {...register("currency")} maxLength={3} />
        </Field>
        <Field label="Operating country codes (comma-separated)" error={errors.operating_countries_text?.message}>
          <input {...register("operating_countries_text")} />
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
  const decision = useMutation({
    mutationFn: (action: "approve" | "reject") =>
      decideApplication(application.id, action, reason),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["platform", "applications"] }),
  });
  const activation = useMutation({
    mutationFn: (tenantId: string) => activateTenant(tenantId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["platform", "applications"] }),
  });

  return (
    <article className="application">
      <div>
        <span className={`badge ${application.status.toLowerCase()}`}>{application.status}</span>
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
      {application.status === "APPROVED" && application.tenant_id && (
        <button disabled={activation.isPending} onClick={() => activation.mutate(application.tenant_id!)}>
          {activation.isPending ? "Activating…" : "Activate and send invite"}
        </button>
      )}
      {(decision.error || activation.error) && (
        <p className="error" role="alert">{(decision.error || activation.error)?.message}</p>
      )}
      {activation.data && (
        <p className="success-note">Activated. Local email: {activation.data.invitation_preview}</p>
      )}
    </article>
  );
}

function PlatformAdmin() {
  const applications = useQuery({
    queryKey: ["platform", "applications"],
    queryFn: listApplications,
  });
  return (
    <section>
      <div className="page-heading">
        <p className="eyebrow">Platform administration</p>
        <h1>Company review queue</h1>
        <p>Approval reserves an isolated tenant. Activation provisions its first administrator.</p>
      </div>
      <div className="card">
        {applications.isLoading && <p>Loading applications…</p>}
        {applications.error && <p className="error" role="alert">{applications.error.message}</p>}
        {applications.data?.length === 0 && <p>No applications have been submitted.</p>}
        {applications.data?.map((application) => (
          <ApplicationCard key={application.id} application={application} />
        ))}
      </div>
    </section>
  );
}

function InvitationAcceptance() {
  const { token } = useParams();
  const acceptance = useMutation({
    mutationFn: () => acceptInvitation(token!),
  });
  return (
    <section className="card">
      <p className="eyebrow">Secure invitation</p>
      <h1>Activate portal access</h1>
      <p>This one-time link activates the membership; normal authorization still applies.</p>
      <button disabled={!token || acceptance.isPending || acceptance.isSuccess} onClick={() => acceptance.mutate()}>
        {acceptance.isSuccess ? "Portal activated" : "Accept invitation"}
      </button>
      {acceptance.error && <p className="error">{acceptance.error.message}</p>}
    </section>
  );
}

function App() {
  return (
    <>
      <header>
        <NavLink to="/" className="brand">Workforce<span>Ops</span></NavLink>
        <nav aria-label="Primary">
          <NavLink to="/">Company application</NavLink>
          <NavLink to="/platform">Platform review</NavLink>
          <NavLink to="/operations">Operations</NavLink>
          <NavLink to="/workforce">Workforce</NavLink>
          <NavLink to="/documents">Documents</NavLink>
          <NavLink to="/timesheets">Timesheets</NavLink>
          <NavLink to="/accounts">Accounts</NavLink>
        </nav>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<CompanyOnboarding />} />
          <Route path="/platform" element={<PlatformAdmin />} />
          <Route path="/operations/*" element={<Operations />} />
          <Route path="/workforce/*" element={<Workforce />} />
          <Route path="/documents" element={<Documents />} />
          <Route path="/timesheets" element={<Timesheets />} />
          <Route path="/accounts/*" element={<Accounts />} />
          <Route path="/invitations/:token" element={<InvitationAcceptance />} />
        </Routes>
      </main>
      <footer>Secure tenant isolation · Auditable lifecycle · Synthetic local data only</footer>
    </>
  );
}

export default App;
