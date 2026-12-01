import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm, useWatch } from "react-hook-form";
import { NavLink, Navigate, Route, Routes } from "react-router";
import { z } from "zod";

import {
  createClient,
  createImplementation,
  createVendor,
  listClients,
  listImplementations,
  listVendors,
} from "./api";

const phone = z.string().regex(/^\+[1-9]\d{7,14}$/, "Use E.164 format").or(z.literal(""));
const optionalUrl = z.url("Enter a complete URL").or(z.literal(""));
const code = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,29}$/, "Use 2–30 letters, numbers, _ or -");

const addressShape = {
  address_line1: z.string().min(3),
  address_line2: z.string(),
  city: z.string().min(2),
  region: z.string(),
  postal_code: z.string().min(2),
  country: z.string().regex(/^[A-Za-z]{2}$/, "Use a two-letter country code"),
};

const contactShape = {
  primary_contact_name: z.string().min(2),
  primary_contact_title: z.string(),
  primary_contact_email: z.email(),
  primary_contact_phone: phone,
};

const clientSchema = z.object({
  code,
  legal_name: z.string().min(2),
  display_name: z.string().min(2),
  status: z.enum(["ACTIVE", "INACTIVE"]),
  industry: z.string().min(2),
  website: optionalUrl,
  tax_identifier: z.string(),
  ...addressShape,
  ...contactShape,
  billing_contact_name: z.string(),
  billing_contact_email: z.email().or(z.literal("")),
  notes: z.string().max(4000),
});

const implementationSchema = z
  .object({
    client_id: z.uuid("Select a client"),
    code,
    name: z.string().min(2),
    description: z.string().min(5),
    status: z.enum(["PLANNED", "IN_PROGRESS", "LIVE", "ON_HOLD", "CLOSED"]),
    technology_stack_text: z.string().min(1),
    hosting_model: z.string().min(2),
    source_control_url: optionalUrl,
    data_classification: z.string().min(2),
    planned_start_date: z.string(),
    target_go_live_date: z.string(),
    project_manager_name: z.string().min(2),
    project_manager_email: z.email(),
    project_manager_phone: phone,
    support_model: z.string().min(2),
    support_timezone: z.string().min(3),
    support_hours: z.string().min(2),
    support_email: z.email(),
    support_phone: phone,
    escalation_contact_name: z.string().min(2),
    escalation_contact_email: z.email(),
    escalation_contact_phone: phone,
  })
  .refine(
    (value) =>
      !value.planned_start_date ||
      !value.target_go_live_date ||
      value.target_go_live_date >= value.planned_start_date,
    { message: "Go-live date cannot precede start date", path: ["target_go_live_date"] },
  );

const vendorSchema = z
  .object({
    client_id: z.uuid("Select a client"),
    implementation_id: z.uuid("Select an implementation"),
    code,
    legal_name: z.string().min(2),
    trading_name: z.string(),
    vendor_type: z.string().min(2),
    status: z.enum(["ACTIVE", "INACTIVE"]),
    website: optionalUrl,
    ...addressShape,
    ...contactShape,
    technical_contact_name: z.string().min(2),
    technical_contact_email: z.email(),
    technical_contact_phone: phone,
    technology_products_text: z.string().min(1),
    service_description: z.string().min(5),
    integration_method: z.string().min(2),
    data_access_level: z.string().min(2),
    support_tier: z.string().min(2),
    support_timezone: z.string().min(3),
    support_hours: z.string().min(2),
    support_email: z.email(),
    support_phone: phone,
    support_portal_url: optionalUrl,
    escalation_contact_name: z.string().min(2),
    escalation_contact_email: z.email(),
    escalation_contact_phone: phone,
    contract_start_date: z.string(),
    contract_end_date: z.string(),
    notes: z.string().max(4000),
  })
  .refine(
    (value) =>
      !value.contract_start_date ||
      !value.contract_end_date ||
      value.contract_end_date >= value.contract_start_date,
    { message: "Contract end cannot precede start", path: ["contract_end_date"] },
  );

type ClientForm = z.infer<typeof clientSchema>;
type ImplementationForm = z.infer<typeof implementationSchema>;
type VendorForm = z.infer<typeof vendorSchema>;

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

function SuccessMessage({ text }: { text: string }) {
  return <p className="success-note" role="status">{text}</p>;
}

function ClientOnboarding() {
  const queryClient = useQueryClient();
  const clients = useQuery({ queryKey: ["acme-demo", "clients"], queryFn: listClients });
  const form = useForm<ClientForm>({
    resolver: zodResolver(clientSchema),
    defaultValues: {
      status: "ACTIVE",
      country: "US",
      address_line2: "",
      region: "NY",
      website: "",
      tax_identifier: "",
      primary_contact_title: "",
      primary_contact_phone: "",
      billing_contact_name: "",
      billing_contact_email: "",
      notes: "",
    },
  });
  const mutation = useMutation({
    mutationFn: createClient,
    onSuccess: () => {
      form.reset();
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "clients"] });
    },
  });

  return (
    <OnboardingPage title="Client onboarding" subtitle="Create a company-scoped client and its commercial contacts.">
      <form className="card form-section form-grid" onSubmit={form.handleSubmit((value) => mutation.mutate(value))}>
        <div className="form-section-heading">
          <h2>1. Company profile</h2>
          <p className="muted">Legal identity and commercial contacts.</p>
        </div>
        <Field label="Client code" error={form.formState.errors.code?.message}><input {...form.register("code")} /></Field>
        <Field label="Status"><select {...form.register("status")}><option>ACTIVE</option><option>INACTIVE</option></select></Field>
        <Field label="Legal name" error={form.formState.errors.legal_name?.message}><input {...form.register("legal_name")} /></Field>
        <Field label="Display name" error={form.formState.errors.display_name?.message}><input {...form.register("display_name")} /></Field>
        <Field label="Industry" error={form.formState.errors.industry?.message}><input {...form.register("industry")} /></Field>
        <Field label="Website" error={form.formState.errors.website?.message}><input {...form.register("website")} type="url" /></Field>
        <Field label="EIN / tax ID"><input {...form.register("tax_identifier")} placeholder="XX-XXXXXXX" /></Field>
        <h2>Registered address</h2>
        <Field label="Address line 1" error={form.formState.errors.address_line1?.message}><input {...form.register("address_line1")} /></Field>
        <Field label="Address line 2"><input {...form.register("address_line2")} /></Field>
        <Field label="City" error={form.formState.errors.city?.message}><input {...form.register("city")} /></Field>
        <Field label="State"><input {...form.register("region")} placeholder="NY" maxLength={2} /></Field>
        <Field label="ZIP code" error={form.formState.errors.postal_code?.message}><input {...form.register("postal_code")} /></Field>
        <Field label="Country code" error={form.formState.errors.country?.message}><input {...form.register("country")} maxLength={2} /></Field>
        <h2>Contacts</h2>
        <Field label="Primary contact name" error={form.formState.errors.primary_contact_name?.message}><input {...form.register("primary_contact_name")} /></Field>
        <Field label="Primary contact title"><input {...form.register("primary_contact_title")} /></Field>
        <Field label="Primary contact email" error={form.formState.errors.primary_contact_email?.message}><input {...form.register("primary_contact_email")} type="email" /></Field>
        <Field label="Primary contact phone" error={form.formState.errors.primary_contact_phone?.message}><input {...form.register("primary_contact_phone")} placeholder="+12025550100" /></Field>
        <Field label="Billing contact name"><input {...form.register("billing_contact_name")} /></Field>
        <Field label="Billing contact email" error={form.formState.errors.billing_contact_email?.message}><input {...form.register("billing_contact_email")} type="email" /></Field>
        <Field label="Notes"><textarea {...form.register("notes")} /></Field>
        {form.formState.isSubmitted && Object.keys(form.formState.errors).length > 0 && (
          <p className="error form-span" role="alert">Fix the highlighted fields before creating the client.</p>
        )}
        {mutation.error && <p className="error" role="alert">{mutation.error.message}</p>}
        {mutation.isSuccess && <SuccessMessage text="Client onboarded." />}
        <button disabled={mutation.isPending}>Create client</button>
      </form>
      <RecordSummary title="Current clients" rows={clients.data?.map((item) => `${item.code} · ${item.display_name}`)} />
    </OnboardingPage>
  );
}

function ImplementationOnboarding() {
  const queryClient = useQueryClient();
  const clients = useQuery({ queryKey: ["acme-demo", "clients"], queryFn: listClients });
  const implementations = useQuery({ queryKey: ["acme-demo", "implementations"], queryFn: () => listImplementations() });
  const form = useForm<ImplementationForm>({
    resolver: zodResolver(implementationSchema),
    defaultValues: {
      status: "PLANNED",
      hosting_model: "CLOUD",
      data_classification: "CONFIDENTIAL",
      support_model: "BUSINESS_HOURS",
      support_timezone: "America/New_York",
      project_manager_phone: "",
      support_phone: "",
      escalation_contact_phone: "",
      source_control_url: "",
      planned_start_date: "",
      target_go_live_date: "",
    },
  });
  const mutation = useMutation({
    mutationFn: (value: ImplementationForm) =>
      createImplementation({
        ...value,
        technology_stack: value.technology_stack_text.split(",").map((item) => item.trim()).filter(Boolean),
        technology_stack_text: undefined,
        planned_start_date: value.planned_start_date || null,
        target_go_live_date: value.target_go_live_date || null,
      }),
    onSuccess: () => {
      form.reset();
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "implementations"] });
    },
  });

  return (
    <OnboardingPage title="Implementation onboarding" subtitle="Associate delivery, technology, and support ownership with a client.">
      <form className="card form-section form-grid" onSubmit={form.handleSubmit((value) => mutation.mutate(value))}>
        <div className="form-section-heading">
          <h2>1. Implementation</h2>
          <p className="muted">Delivery ownership linked to a client.</p>
        </div>
        <Field label="Client" error={form.formState.errors.client_id?.message}><select {...form.register("client_id")}><option value="">Select client</option>{clients.data?.map((item) => <option key={item.id} value={item.id}>{item.display_name}</option>)}</select></Field>
        <Field label="Implementation code" error={form.formState.errors.code?.message}><input {...form.register("code")} /></Field>
        <Field label="Name" error={form.formState.errors.name?.message}><input {...form.register("name")} /></Field>
        <Field label="Status"><select {...form.register("status")}><option>PLANNED</option><option>IN_PROGRESS</option><option>LIVE</option><option>ON_HOLD</option><option>CLOSED</option></select></Field>
        <Field label="Description" error={form.formState.errors.description?.message}><textarea {...form.register("description")} /></Field>
        <Field label="Planned start"><input {...form.register("planned_start_date")} type="date" /></Field>
        <Field label="Target go-live" error={form.formState.errors.target_go_live_date?.message}><input {...form.register("target_go_live_date")} type="date" /></Field>
        <h2>Technology</h2>
        <Field label="Technology stack (comma-separated)"><input {...form.register("technology_stack_text")} /></Field>
        <Field label="Hosting model"><input {...form.register("hosting_model")} /></Field>
        <Field label="Source control URL"><input {...form.register("source_control_url")} type="url" /></Field>
        <Field label="Data classification"><input {...form.register("data_classification")} /></Field>
        <h2>Delivery contact</h2>
        <Field label="Project manager name"><input {...form.register("project_manager_name")} /></Field>
        <Field label="Project manager email"><input {...form.register("project_manager_email")} type="email" /></Field>
        <Field label="Project manager phone"><input {...form.register("project_manager_phone")} /></Field>
        <h2>Support and escalation</h2>
        <Field label="Support model"><input {...form.register("support_model")} /></Field>
        <Field label="Support timezone"><input {...form.register("support_timezone")} /></Field>
        <Field label="Support hours"><input {...form.register("support_hours")} /></Field>
        <Field label="Support email"><input {...form.register("support_email")} type="email" /></Field>
        <Field label="Support phone"><input {...form.register("support_phone")} /></Field>
        <Field label="Escalation contact name"><input {...form.register("escalation_contact_name")} /></Field>
        <Field label="Escalation contact email"><input {...form.register("escalation_contact_email")} type="email" /></Field>
        <Field label="Escalation contact phone"><input {...form.register("escalation_contact_phone")} /></Field>
        {mutation.error && <p className="error" role="alert">{mutation.error.message}</p>}
        {mutation.isSuccess && <SuccessMessage text="Implementation onboarded." />}
        <button disabled={mutation.isPending}>Create implementation</button>
      </form>
      <RecordSummary title="Current implementations" rows={implementations.data?.map((item) => `${item.code} · ${item.name}`)} />
    </OnboardingPage>
  );
}

function VendorOnboarding() {
  const queryClient = useQueryClient();
  const clients = useQuery({ queryKey: ["acme-demo", "clients"], queryFn: listClients });
  const form = useForm<VendorForm>({
    resolver: zodResolver(vendorSchema),
    defaultValues: {
      status: "ACTIVE",
      country: "US",
      address_line2: "",
      region: "NY",
      website: "",
      trading_name: "",
      primary_contact_title: "",
      primary_contact_phone: "",
      technical_contact_phone: "",
      support_phone: "",
      support_portal_url: "",
      escalation_contact_phone: "",
      support_timezone: "America/New_York",
      contract_start_date: "",
      contract_end_date: "",
      notes: "",
    },
  });
  const selectedClient = useWatch({ control: form.control, name: "client_id" });
  const implementations = useQuery({
    queryKey: ["acme-demo", "implementations", selectedClient],
    queryFn: () => listImplementations(selectedClient),
    enabled: Boolean(selectedClient),
  });
  const vendors = useQuery({ queryKey: ["acme-demo", "vendors"], queryFn: listVendors });
  const mutation = useMutation({
    mutationFn: (value: VendorForm) =>
      createVendor({
        ...value,
        technology_products: value.technology_products_text.split(",").map((item) => item.trim()).filter(Boolean),
        technology_products_text: undefined,
        contract_start_date: value.contract_start_date || null,
        contract_end_date: value.contract_end_date || null,
      }),
    onSuccess: () => {
      form.reset();
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "vendors"] });
    },
  });

  return (
    <OnboardingPage title="Vendor onboarding" subtitle="Link vendor services to the selected client and implementation.">
      <form className="card form-section form-grid" onSubmit={form.handleSubmit((value) => mutation.mutate(value))}>
        <div className="form-section-heading">
          <h2>1. Vendor assignment</h2>
          <p className="muted">Link vendor services to client and implementation.</p>
        </div>
        <Field label="Client" error={form.formState.errors.client_id?.message}><select {...form.register("client_id")}><option value="">Select client</option>{clients.data?.map((item) => <option key={item.id} value={item.id}>{item.display_name}</option>)}</select></Field>
        <Field label="Implementation" error={form.formState.errors.implementation_id?.message}><select {...form.register("implementation_id")} disabled={!selectedClient}><option value="">Select implementation</option>{implementations.data?.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
        <Field label="Vendor code" error={form.formState.errors.code?.message}><input {...form.register("code")} /></Field>
        <Field label="Status"><select {...form.register("status")}><option>ACTIVE</option><option>INACTIVE</option></select></Field>
        <Field label="Legal name" error={form.formState.errors.legal_name?.message}><input {...form.register("legal_name")} /></Field>
        <Field label="Trading name"><input {...form.register("trading_name")} /></Field>
        <Field label="Vendor type" error={form.formState.errors.vendor_type?.message}><input {...form.register("vendor_type")} /></Field>
        <Field label="Website"><input {...form.register("website")} type="url" /></Field>
        <h2>Registered address</h2>
        <Field label="Address line 1"><input {...form.register("address_line1")} /></Field>
        <Field label="Address line 2"><input {...form.register("address_line2")} /></Field>
        <Field label="City"><input {...form.register("city")} /></Field>
        <Field label="State"><input {...form.register("region")} placeholder="NY" maxLength={2} /></Field>
        <Field label="ZIP code"><input {...form.register("postal_code")} /></Field>
        <Field label="Country code"><input {...form.register("country")} maxLength={2} /></Field>
        <h2>Contacts</h2>
        <Field label="Primary contact name"><input {...form.register("primary_contact_name")} /></Field>
        <Field label="Primary contact title"><input {...form.register("primary_contact_title")} /></Field>
        <Field label="Primary contact email"><input {...form.register("primary_contact_email")} type="email" /></Field>
        <Field label="Primary contact phone"><input {...form.register("primary_contact_phone")} /></Field>
        <Field label="Technical contact name"><input {...form.register("technical_contact_name")} /></Field>
        <Field label="Technical contact email"><input {...form.register("technical_contact_email")} type="email" /></Field>
        <Field label="Technical contact phone"><input {...form.register("technical_contact_phone")} /></Field>
        <h2>Technology and service</h2>
        <Field label="Products / technologies (comma-separated)"><input {...form.register("technology_products_text")} /></Field>
        <Field label="Service description"><textarea {...form.register("service_description")} /></Field>
        <Field label="Integration method"><input {...form.register("integration_method")} /></Field>
        <Field label="Data access level"><input {...form.register("data_access_level")} /></Field>
        <h2>Support and contract</h2>
        <Field label="Support tier"><input {...form.register("support_tier")} /></Field>
        <Field label="Support timezone"><input {...form.register("support_timezone")} /></Field>
        <Field label="Support hours"><input {...form.register("support_hours")} /></Field>
        <Field label="Support email"><input {...form.register("support_email")} type="email" /></Field>
        <Field label="Support phone"><input {...form.register("support_phone")} /></Field>
        <Field label="Support portal URL"><input {...form.register("support_portal_url")} type="url" /></Field>
        <Field label="Escalation contact name"><input {...form.register("escalation_contact_name")} /></Field>
        <Field label="Escalation contact email"><input {...form.register("escalation_contact_email")} type="email" /></Field>
        <Field label="Escalation contact phone"><input {...form.register("escalation_contact_phone")} /></Field>
        <Field label="Contract start"><input {...form.register("contract_start_date")} type="date" /></Field>
        <Field label="Contract end" error={form.formState.errors.contract_end_date?.message}><input {...form.register("contract_end_date")} type="date" /></Field>
        <Field label="Notes"><textarea {...form.register("notes")} /></Field>
        {mutation.error && <p className="error" role="alert">{mutation.error.message}</p>}
        {mutation.isSuccess && <SuccessMessage text="Vendor onboarded." />}
        <button disabled={mutation.isPending}>Create vendor</button>
      </form>
      <RecordSummary title="Current vendors" rows={vendors.data?.map((item) => `${item.code} · ${item.legal_name}`)} />
    </OnboardingPage>
  );
}

function OnboardingPage({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Operational onboarding</p>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {children}
    </div>
  );
}

function RecordSummary({ title, rows }: { title: string; rows?: string[] }) {
  return (
    <aside className="card form-section record-summary">
      <div className="form-section-heading">
        <h2>{title}</h2>
        <p className="muted">Existing records in this workspace.</p>
      </div>
      {!rows?.length ? <p className="muted">No records yet.</p> : <ul>{rows.map((row) => <li key={row}>{row}</li>)}</ul>}
    </aside>
  );
}

export function Operations() {
  return (
    <section className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Operations</p>
        <h1>Clients, implementations, and vendors</h1>
        <p>Ordered onboarding cards for commercial and delivery masters.</p>
      </div>
      <nav className="section-nav" aria-label="Operational onboarding">
        <NavLink to="/operations/clients">Clients</NavLink>
        <NavLink to="/operations/implementations">Implementations</NavLink>
        <NavLink to="/operations/vendors">Vendors</NavLink>
      </nav>
      <Routes>
        <Route path="clients" element={<ClientOnboarding />} />
        <Route path="implementations" element={<ImplementationOnboarding />} />
        <Route path="vendors" element={<VendorOnboarding />} />
        <Route index element={<Navigate to="clients" replace />} />
      </Routes>
    </section>
  );
}
