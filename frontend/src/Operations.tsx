import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Link } from "react-router";
import { z } from "zod";

import {
  assignWorker,
  createClient,
  createImplementation,
  createProject,
  createVendor,
  deleteClient,
  deleteImplementation,
  deleteProject,
  deleteVendor,
  deleteWorkerAssignment,
  getWorkerPrivate,
  listClients,
  listImplementations,
  listProjects,
  listTimesheetAssignments,
  listVendors,
  listWorkers,
  updateClient,
  updateImplementation,
  updateProject,
  updateVendor,
  updateWorkerAssignment,
  uploadProjectDocument,
  type Client,
  type Implementation,
  type Project,
  type Vendor,
} from "./api";
import { useAuth } from "./auth";
import {
  FeatureConfirmDialog,
  FeatureDialog,
  FeatureDialogLinks,
  FeatureHub,
  FeatureManageableRecords,
  formatFeatureCode,
  type FeatureTile,
} from "./FeatureWorkspace";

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

const projectSchema = z
  .object({
    client_id: z.uuid(),
    implementation_id: z.uuid(),
    vendor_id: z.uuid(),
    code: z.string().min(2),
    name: z.string().min(2),
    description: z.string().min(5),
    technology_stack_text: z.string().min(1),
    status: z.enum(["PLANNED", "ACTIVE", "ON_HOLD", "COMPLETED"]),
    start_date: z.string().min(1),
    end_date: z.string(),
    location_type: z.enum(["REMOTE", "HYBRID", "ONSITE"]),
    location_city: z.string(),
    location_country: z.string().regex(/^[A-Za-z]{2}$/),
    manager_name: z.string().min(2),
    manager_email: z.email(),
    manager_phone: phone,
  })
  .refine((value) => !value.end_date || value.end_date >= value.start_date, {
    message: "End date cannot precede start date",
    path: ["end_date"],
  })
  .refine((value) => value.location_type === "REMOTE" || value.location_city.length >= 2, {
    message: "City is required for hybrid and onsite work",
    path: ["location_city"],
  });

const assignmentSchema = z
  .object({
    worker_id: z.uuid(),
    project_id: z.uuid(),
    role_title: z.string().min(2),
    start_date: z.string().min(1),
    end_date: z.string(),
  })
  .refine((value) => !value.end_date || value.end_date >= value.start_date, {
    message: "End date cannot precede start date",
    path: ["end_date"],
  });

type ClientForm = z.infer<typeof clientSchema>;
type ImplementationForm = z.infer<typeof implementationSchema>;
type VendorForm = z.infer<typeof vendorSchema>;
type ProjectForm = z.infer<typeof projectSchema>;
type AssignmentForm = z.infer<typeof assignmentSchema>;

function blank(value: string | null | undefined): string {
  return value ?? "";
}

function dateInput(value: string | null | undefined): string {
  return value ? value.slice(0, 10) : "";
}

function clientToForm(item: Client): ClientForm {
  return {
    code: item.code,
    legal_name: item.legal_name,
    display_name: item.display_name,
    status: (item.status as ClientForm["status"]) || "ACTIVE",
    industry: item.industry,
    website: blank(item.website),
    tax_identifier: blank(item.tax_identifier),
    address_line1: blank(item.address_line1),
    address_line2: blank(item.address_line2),
    city: blank(item.city),
    region: blank(item.region),
    postal_code: blank(item.postal_code),
    country: blank(item.country) || "US",
    primary_contact_name: item.primary_contact_name,
    primary_contact_title: blank(item.primary_contact_title),
    primary_contact_email: blank(item.primary_contact_email),
    primary_contact_phone: blank(item.primary_contact_phone),
    billing_contact_name: blank(item.billing_contact_name),
    billing_contact_email: blank(item.billing_contact_email),
    notes: blank(item.notes),
  };
}

function implementationToForm(item: Implementation): ImplementationForm {
  return {
    client_id: item.client_id,
    code: item.code,
    name: item.name,
    description: blank(item.description),
    status: (item.status as ImplementationForm["status"]) || "PLANNED",
    technology_stack_text: (item.technology_stack ?? []).join(", "),
    hosting_model: blank(item.hosting_model) || "CLOUD",
    source_control_url: blank(item.source_control_url),
    data_classification: blank(item.data_classification) || "CONFIDENTIAL",
    planned_start_date: dateInput(item.planned_start_date),
    target_go_live_date: dateInput(item.target_go_live_date),
    project_manager_name: blank(item.project_manager_name),
    project_manager_email: blank(item.project_manager_email),
    project_manager_phone: blank(item.project_manager_phone),
    support_model: blank(item.support_model) || "BUSINESS_HOURS",
    support_timezone: blank(item.support_timezone) || "America/New_York",
    support_hours: blank(item.support_hours),
    support_email: blank(item.support_email),
    support_phone: blank(item.support_phone),
    escalation_contact_name: blank(item.escalation_contact_name),
    escalation_contact_email: blank(item.escalation_contact_email),
    escalation_contact_phone: blank(item.escalation_contact_phone),
  };
}

function vendorToForm(item: Vendor): VendorForm {
  return {
    client_id: item.client_id,
    implementation_id: item.implementation_id,
    code: item.code,
    legal_name: item.legal_name,
    trading_name: blank(item.trading_name),
    vendor_type: blank(item.vendor_type),
    status: (item.status as VendorForm["status"]) || "ACTIVE",
    website: blank(item.website),
    address_line1: blank(item.address_line1),
    address_line2: blank(item.address_line2),
    city: blank(item.city),
    region: blank(item.region),
    postal_code: blank(item.postal_code),
    country: blank(item.country) || "US",
    primary_contact_name: blank(item.primary_contact_name),
    primary_contact_title: blank(item.primary_contact_title),
    primary_contact_email: blank(item.primary_contact_email),
    primary_contact_phone: blank(item.primary_contact_phone),
    technical_contact_name: blank(item.technical_contact_name),
    technical_contact_email: blank(item.technical_contact_email),
    technical_contact_phone: blank(item.technical_contact_phone),
    technology_products_text: (item.technology_products ?? []).join(", "),
    service_description: blank(item.service_description),
    integration_method: blank(item.integration_method),
    data_access_level: blank(item.data_access_level),
    support_tier: blank(item.support_tier),
    support_timezone: blank(item.support_timezone) || "America/New_York",
    support_hours: blank(item.support_hours),
    support_email: blank(item.support_email),
    support_phone: blank(item.support_phone),
    support_portal_url: blank(item.support_portal_url),
    escalation_contact_name: blank(item.escalation_contact_name),
    escalation_contact_email: blank(item.escalation_contact_email),
    escalation_contact_phone: blank(item.escalation_contact_phone),
    contract_start_date: dateInput(item.contract_start_date),
    contract_end_date: dateInput(item.contract_end_date),
    notes: blank(item.notes),
  };
}

function projectToForm(item: Project): ProjectForm {
  return {
    client_id: item.client_id,
    implementation_id: item.implementation_id,
    vendor_id: item.vendor_id,
    code: item.code,
    name: item.name,
    description: blank(item.description),
    technology_stack_text: (item.technology_stack ?? []).join(", "),
    status: (item.status as ProjectForm["status"]) || "PLANNED",
    start_date: dateInput(item.start_date),
    end_date: dateInput(item.end_date),
    location_type: (item.location_type as ProjectForm["location_type"]) || "REMOTE",
    location_city: blank(item.location_city),
    location_country: blank(item.location_country) || "US",
    manager_name: blank(item.manager_name),
    manager_email: blank(item.manager_email),
    manager_phone: blank(item.manager_phone),
  };
}

function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: ReactNode;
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
  return (
    <p className="success-note" role="status">
      {text}
    </p>
  );
}

function OperationsPageLinks({
  current,
}: {
  current: "clients" | "vendors" | "implementations" | "mapping";
}) {
  return (
    <nav className="doc-page-links" aria-label="Operations pages">
      <Link to="/operations/clients" className={current === "clients" ? "active" : undefined}>
        Clients
      </Link>
      <Link to="/operations/vendors" className={current === "vendors" ? "active" : undefined}>
        Vendors
      </Link>
      <Link
        to="/operations/implementations"
        className={current === "implementations" ? "active" : undefined}
      >
        Implementations
      </Link>
      <Link to="/operations/mapping" className={current === "mapping" ? "active" : undefined}>
        Mapping
      </Link>
    </nav>
  );
}

function OnboardingPage({
  title,
  subtitle,
  current,
  children,
}: {
  title: string;
  subtitle: string;
  current: "clients" | "vendors" | "implementations" | "mapping";
  children: ReactNode;
}) {
  return (
    <div className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Operations</p>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      <OperationsPageLinks current={current} />
      {children}
    </div>
  );
}

function FormSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="card form-section">
      <div className="form-section-heading">
        <h2>{title}</h2>
        {description ? <p className="muted">{description}</p> : null}
      </div>
      <div className="form-grid">{children}</div>
    </div>
  );
}

const clientFormDefaults: Partial<ClientForm> = {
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
};

export function ClientsPage() {
  const queryClient = useQueryClient();
  const [activeFeature, setActiveFeature] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  // PERF-R3: list masters when list/edit needs them.
  const clients = useQuery({
    queryKey: ["acme-demo", "clients"],
    queryFn: listClients,
    enabled: activeFeature === "list" || activeFeature === "create" || Boolean(editingId),
  });
  const form = useForm<ClientForm>({
    resolver: zodResolver(clientSchema),
    defaultValues: clientFormDefaults,
  });
  const mutation = useMutation({
    mutationFn: (value: ClientForm) =>
      editingId ? updateClient(editingId, value) : createClient(value),
    onSuccess: () => {
      form.reset(clientFormDefaults);
      setEditingId(null);
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "clients"] });
      setActiveFeature("list");
    },
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteClient(id),
    onSuccess: () => {
      setPendingDeleteId(null);
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "clients"] });
    },
  });
  const pendingDelete = clients.data?.find((item) => item.id === pendingDeleteId);
  const openCreate = () => {
    setEditingId(null);
    form.reset(clientFormDefaults);
    mutation.reset();
    setActiveFeature("create");
  };
  const openEdit = (id: string) => {
    const item = clients.data?.find((row) => row.id === id);
    if (!item) return;
    setEditingId(id);
    form.reset(clientToForm(item));
    mutation.reset();
    setActiveFeature("create");
  };
  const clientTiles = useMemo(
    (): FeatureTile[] => [
      {
        id: "create",
        title: "Create client",
        description: "Onboard a company-scoped client and commercial contacts.",
      },
      {
        id: "list",
        title: "Current clients",
        description: "Review, edit, or remove clients on this workspace.",
        meta: clients.data ? `${clients.data.length} clients` : undefined,
      },
    ],
    [clients.data],
  );

  return (
    <OnboardingPage
      current="clients"
      title="Clients"
      subtitle="Choose a feature below to create a client or manage the current list."
    >
      <FeatureHub
        tiles={clientTiles}
        activeId={activeFeature}
        onSelect={(id) => {
          if (id === "create") openCreate();
          else {
            setEditingId(null);
            setActiveFeature(id);
          }
        }}
      />
      <FeatureDialog
        open={activeFeature === "create"}
        title={editingId ? "Edit client" : "Create client"}
        description="Legal identity and commercial contacts."
        onClose={() => {
          setActiveFeature(null);
          setEditingId(null);
        }}
        wide
      >
      <form
        className="form-grid"
        onSubmit={form.handleSubmit((value) => mutation.mutate(value))}
      >
        <div className="form-section-heading">
          <h2>1. Company profile</h2>
          <p className="muted">Legal identity and commercial contacts.</p>
        </div>
        <Field label="Client code" error={form.formState.errors.code?.message}>
          <input {...form.register("code")} />
        </Field>
        <Field label="Status">
          <select {...form.register("status")}>
            <option>ACTIVE</option>
            <option>INACTIVE</option>
          </select>
        </Field>
        <Field label="Legal name" error={form.formState.errors.legal_name?.message}>
          <input {...form.register("legal_name")} />
        </Field>
        <Field label="Display name" error={form.formState.errors.display_name?.message}>
          <input {...form.register("display_name")} />
        </Field>
        <Field label="Industry" error={form.formState.errors.industry?.message}>
          <input {...form.register("industry")} />
        </Field>
        <Field label="Website" error={form.formState.errors.website?.message}>
          <input {...form.register("website")} type="url" />
        </Field>
        <Field label="EIN / tax ID">
          <input {...form.register("tax_identifier")} placeholder="XX-XXXXXXX" />
        </Field>
        <h2>Registered address</h2>
        <Field label="Address line 1" error={form.formState.errors.address_line1?.message}>
          <input {...form.register("address_line1")} />
        </Field>
        <Field label="Address line 2">
          <input {...form.register("address_line2")} />
        </Field>
        <Field label="City" error={form.formState.errors.city?.message}>
          <input {...form.register("city")} />
        </Field>
        <Field label="State">
          <input {...form.register("region")} placeholder="NY" maxLength={2} />
        </Field>
        <Field label="ZIP code" error={form.formState.errors.postal_code?.message}>
          <input {...form.register("postal_code")} />
        </Field>
        <Field label="Country code" error={form.formState.errors.country?.message}>
          <input {...form.register("country")} maxLength={2} />
        </Field>
        <h2>Contacts</h2>
        <Field
          label="Primary contact name"
          error={form.formState.errors.primary_contact_name?.message}
        >
          <input {...form.register("primary_contact_name")} />
        </Field>
        <Field label="Primary contact title">
          <input {...form.register("primary_contact_title")} />
        </Field>
        <Field
          label="Primary contact email"
          error={form.formState.errors.primary_contact_email?.message}
        >
          <input {...form.register("primary_contact_email")} type="email" />
        </Field>
        <Field
          label="Primary contact phone"
          error={form.formState.errors.primary_contact_phone?.message}
        >
          <input {...form.register("primary_contact_phone")} placeholder="+12025550100" />
        </Field>
        <Field label="Billing contact name">
          <input {...form.register("billing_contact_name")} />
        </Field>
        <Field
          label="Billing contact email"
          error={form.formState.errors.billing_contact_email?.message}
        >
          <input {...form.register("billing_contact_email")} type="email" />
        </Field>
        <Field label="Notes">
          <textarea {...form.register("notes")} />
        </Field>
        {form.formState.isSubmitted && Object.keys(form.formState.errors).length > 0 && (
          <p className="error form-span" role="alert">
            Fix the highlighted fields before saving the client.
          </p>
        )}
        {mutation.error && (
          <p className="error" role="alert">
            {mutation.error.message}
          </p>
        )}
        {mutation.isSuccess && (
          <SuccessMessage text={editingId ? "Client updated." : "Client onboarded."} />
        )}
        <button disabled={mutation.isPending}>
          {editingId ? "Save client" : "Create client"}
        </button>
      </form>
      </FeatureDialog>
      <FeatureDialog
        open={activeFeature === "list"}
        title="Current clients"
        description="Clients already registered for this workspace."
        onClose={() => setActiveFeature(null)}
      >
        {clients.isLoading && <p className="muted">Loading clients…</p>}
        {clients.error && (
          <p className="error" role="alert">
            {clients.error.message}
          </p>
        )}
        {!clients.isLoading && (
          <FeatureManageableRecords
            addLabel="Add client"
            onAdd={openCreate}
            onEdit={openEdit}
            onDelete={setPendingDeleteId}
            busyId={deleteMutation.isPending ? pendingDeleteId : null}
            records={clients.data?.map((item) => ({
              id: item.id,
              title: item.display_name,
              meta: [
                { label: "Code", value: item.code },
                { label: "Status", value: formatFeatureCode(item.status) },
              ],
            }))}
          />
        )}
      </FeatureDialog>
      <FeatureConfirmDialog
        open={Boolean(pendingDeleteId)}
        title="Delete client"
        description={
          pendingDelete
            ? `Remove ${pendingDelete.display_name} (${pendingDelete.code}) from this workspace?`
            : "Remove this client from the workspace?"
        }
        busy={deleteMutation.isPending}
        error={deleteMutation.error?.message}
        onConfirm={() => {
          if (pendingDeleteId) deleteMutation.mutate(pendingDeleteId);
        }}
        onClose={() => {
          if (!deleteMutation.isPending) {
            setPendingDeleteId(null);
            deleteMutation.reset();
          }
        }}
      />
    </OnboardingPage>
  );
}

const implementationFormDefaults: Partial<ImplementationForm> = {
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
};

function buildImplementationPayload(value: ImplementationForm) {
  return {
    ...value,
    technology_stack: value.technology_stack_text
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
    technology_stack_text: undefined,
    planned_start_date: value.planned_start_date || null,
    target_go_live_date: value.target_go_live_date || null,
  };
}

export function ImplementationsPage() {
  const queryClient = useQueryClient();
  const [activeFeature, setActiveFeature] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const clients = useQuery({
    queryKey: ["acme-demo", "clients"],
    queryFn: listClients,
    enabled: activeFeature === "create",
  });
  const implementations = useQuery({
    queryKey: ["acme-demo", "implementations"],
    queryFn: () => listImplementations(),
    enabled: activeFeature === "list" || activeFeature === "create" || Boolean(editingId),
  });
  const form = useForm<ImplementationForm>({
    resolver: zodResolver(implementationSchema),
    defaultValues: implementationFormDefaults,
  });
  const mutation = useMutation({
    mutationFn: (value: ImplementationForm) => {
      const payload = buildImplementationPayload(value);
      return editingId
        ? updateImplementation(editingId, payload)
        : createImplementation(payload);
    },
    onSuccess: () => {
      form.reset(implementationFormDefaults);
      setEditingId(null);
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "implementations"] });
      setActiveFeature("list");
    },
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteImplementation(id),
    onSuccess: () => {
      setPendingDeleteId(null);
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "implementations"] });
    },
  });
  const pendingDelete = implementations.data?.find((item) => item.id === pendingDeleteId);
  const openCreate = () => {
    setEditingId(null);
    form.reset(implementationFormDefaults);
    mutation.reset();
    setActiveFeature("create");
  };
  const openEdit = (id: string) => {
    const item = implementations.data?.find((row) => row.id === id);
    if (!item) return;
    setEditingId(id);
    form.reset(implementationToForm(item));
    mutation.reset();
    setActiveFeature("create");
  };
  const implementationTiles = useMemo(
    (): FeatureTile[] => [
      {
        id: "create",
        title: "Create implementation",
        description: "Associate delivery and support ownership with a client.",
      },
      {
        id: "list",
        title: "Current implementations",
        description: "Review, edit, or remove implementations on this workspace.",
        meta: implementations.data ? `${implementations.data.length} records` : undefined,
      },
    ],
    [implementations.data],
  );

  return (
    <OnboardingPage
      current="implementations"
      title="Implementations"
      subtitle="Choose a feature below to create an implementation or manage the list."
    >
      <FeatureHub
        tiles={implementationTiles}
        activeId={activeFeature}
        onSelect={(id) => {
          if (id === "create") openCreate();
          else {
            setEditingId(null);
            setActiveFeature(id);
          }
        }}
      />
      <FeatureDialog
        open={activeFeature === "create"}
        title={editingId ? "Edit implementation" : "Create implementation"}
        description="Delivery ownership linked to a client."
        onClose={() => {
          setActiveFeature(null);
          setEditingId(null);
        }}
        wide
      >
      <form
        className="form-grid"
        onSubmit={form.handleSubmit((value) => mutation.mutate(value))}
      >
        <div className="form-section-heading">
          <h2>1. Implementation</h2>
          <p className="muted">Delivery ownership linked to a client.</p>
        </div>
        <Field label="Client" error={form.formState.errors.client_id?.message}>
          <select {...form.register("client_id")}>
            <option value="">Select client</option>
            {clients.data?.map((item) => (
              <option key={item.id} value={item.id}>
                {item.display_name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Implementation code" error={form.formState.errors.code?.message}>
          <input {...form.register("code")} />
        </Field>
        <Field label="Name" error={form.formState.errors.name?.message}>
          <input {...form.register("name")} />
        </Field>
        <Field label="Status">
          <select {...form.register("status")}>
            <option>PLANNED</option>
            <option>IN_PROGRESS</option>
            <option>LIVE</option>
            <option>ON_HOLD</option>
            <option>CLOSED</option>
          </select>
        </Field>
        <Field label="Description" error={form.formState.errors.description?.message}>
          <textarea {...form.register("description")} />
        </Field>
        <Field label="Planned start">
          <input {...form.register("planned_start_date")} type="date" />
        </Field>
        <Field label="Target go-live" error={form.formState.errors.target_go_live_date?.message}>
          <input {...form.register("target_go_live_date")} type="date" />
        </Field>
        <h2>Technology</h2>
        <Field label="Technology stack (comma-separated)">
          <input {...form.register("technology_stack_text")} />
        </Field>
        <Field label="Hosting model">
          <input {...form.register("hosting_model")} />
        </Field>
        <Field label="Source control URL">
          <input {...form.register("source_control_url")} type="url" />
        </Field>
        <Field label="Data classification">
          <input {...form.register("data_classification")} />
        </Field>
        <h2>Delivery contact</h2>
        <Field label="Project manager name">
          <input {...form.register("project_manager_name")} />
        </Field>
        <Field label="Project manager email">
          <input {...form.register("project_manager_email")} type="email" />
        </Field>
        <Field label="Project manager phone">
          <input {...form.register("project_manager_phone")} />
        </Field>
        <h2>Support and escalation</h2>
        <Field label="Support model">
          <input {...form.register("support_model")} />
        </Field>
        <Field label="Support timezone">
          <input {...form.register("support_timezone")} />
        </Field>
        <Field label="Support hours">
          <input {...form.register("support_hours")} />
        </Field>
        <Field label="Support email">
          <input {...form.register("support_email")} type="email" />
        </Field>
        <Field label="Support phone">
          <input {...form.register("support_phone")} />
        </Field>
        <Field label="Escalation contact name">
          <input {...form.register("escalation_contact_name")} />
        </Field>
        <Field label="Escalation contact email">
          <input {...form.register("escalation_contact_email")} type="email" />
        </Field>
        <Field label="Escalation contact phone">
          <input {...form.register("escalation_contact_phone")} />
        </Field>
        {mutation.error && (
          <p className="error" role="alert">
            {mutation.error.message}
          </p>
        )}
        {mutation.isSuccess && (
          <SuccessMessage
            text={editingId ? "Implementation updated." : "Implementation onboarded."}
          />
        )}
        <button disabled={mutation.isPending}>
          {editingId ? "Save implementation" : "Create implementation"}
        </button>
      </form>
      </FeatureDialog>
      <FeatureDialog
        open={activeFeature === "list"}
        title="Current implementations"
        description="Implementations already registered for this workspace."
        onClose={() => setActiveFeature(null)}
      >
        {implementations.isLoading && <p className="muted">Loading implementations…</p>}
        {implementations.error && (
          <p className="error" role="alert">
            {implementations.error.message}
          </p>
        )}
        {!implementations.isLoading && (
          <FeatureManageableRecords
            addLabel="Add implementation"
            onAdd={openCreate}
            onEdit={openEdit}
            onDelete={setPendingDeleteId}
            busyId={deleteMutation.isPending ? pendingDeleteId : null}
            records={implementations.data?.map((item) => ({
              id: item.id,
              title: item.name,
              meta: [
                { label: "Code", value: item.code },
                { label: "Status", value: formatFeatureCode(item.status) },
              ],
            }))}
          />
        )}
      </FeatureDialog>
      <FeatureConfirmDialog
        open={Boolean(pendingDeleteId)}
        title="Delete implementation"
        description={
          pendingDelete
            ? `Remove ${pendingDelete.name} (${pendingDelete.code}) from this workspace?`
            : "Remove this implementation from the workspace?"
        }
        busy={deleteMutation.isPending}
        error={deleteMutation.error?.message}
        onConfirm={() => {
          if (pendingDeleteId) deleteMutation.mutate(pendingDeleteId);
        }}
        onClose={() => {
          if (!deleteMutation.isPending) {
            setPendingDeleteId(null);
            deleteMutation.reset();
          }
        }}
      />
    </OnboardingPage>
  );
}

const vendorFormDefaults: Partial<VendorForm> = {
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
};

function buildVendorPayload(value: VendorForm) {
  return {
    ...value,
    technology_products: value.technology_products_text
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
    technology_products_text: undefined,
    contract_start_date: value.contract_start_date || null,
    contract_end_date: value.contract_end_date || null,
  };
}

export function VendorsPage() {
  const queryClient = useQueryClient();
  const [activeFeature, setActiveFeature] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const clients = useQuery({
    queryKey: ["acme-demo", "clients"],
    queryFn: listClients,
    enabled: activeFeature === "create",
  });
  const form = useForm<VendorForm>({
    resolver: zodResolver(vendorSchema),
    defaultValues: vendorFormDefaults,
  });
  const selectedClient = useWatch({ control: form.control, name: "client_id" });
  const implementations = useQuery({
    queryKey: ["acme-demo", "implementations", selectedClient],
    queryFn: () => listImplementations(selectedClient),
    enabled: activeFeature === "create" && Boolean(selectedClient),
  });
  const vendors = useQuery({
    queryKey: ["acme-demo", "vendors"],
    queryFn: listVendors,
    enabled: activeFeature === "list" || activeFeature === "create" || Boolean(editingId),
  });
  const mutation = useMutation({
    mutationFn: (value: VendorForm) => {
      const payload = buildVendorPayload(value);
      return editingId ? updateVendor(editingId, payload) : createVendor(payload);
    },
    onSuccess: () => {
      form.reset(vendorFormDefaults);
      setEditingId(null);
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "vendors"] });
      setActiveFeature("list");
    },
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteVendor(id),
    onSuccess: () => {
      setPendingDeleteId(null);
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "vendors"] });
    },
  });
  const pendingDelete = vendors.data?.find((item) => item.id === pendingDeleteId);
  const openCreate = () => {
    setEditingId(null);
    form.reset(vendorFormDefaults);
    mutation.reset();
    setActiveFeature("create");
  };
  const openEdit = (id: string) => {
    const item = vendors.data?.find((row) => row.id === id);
    if (!item) return;
    setEditingId(id);
    form.reset(vendorToForm(item));
    mutation.reset();
    setActiveFeature("create");
  };
  const vendorTiles = useMemo(
    (): FeatureTile[] => [
      {
        id: "create",
        title: "Create vendor",
        description: "Link vendor services to a client and implementation.",
      },
      {
        id: "list",
        title: "Current vendors",
        description: "Review, edit, or remove vendors on this workspace.",
        meta: vendors.data ? `${vendors.data.length} vendors` : undefined,
      },
    ],
    [vendors.data],
  );

  return (
    <OnboardingPage
      current="vendors"
      title="Vendors"
      subtitle="Choose a feature below to create a vendor or manage the list."
    >
      <FeatureHub
        tiles={vendorTiles}
        activeId={activeFeature}
        onSelect={(id) => {
          if (id === "create") openCreate();
          else {
            setEditingId(null);
            setActiveFeature(id);
          }
        }}
      />
      <FeatureDialog
        open={activeFeature === "create"}
        title={editingId ? "Edit vendor" : "Create vendor"}
        description="Link vendor services to client and implementation."
        onClose={() => {
          setActiveFeature(null);
          setEditingId(null);
        }}
        wide
      >
      <form
        className="form-grid"
        onSubmit={form.handleSubmit((value) => mutation.mutate(value))}
      >
        <div className="form-section-heading">
          <h2>1. Vendor assignment</h2>
          <p className="muted">Link vendor services to client and implementation.</p>
        </div>
        <Field label="Client" error={form.formState.errors.client_id?.message}>
          <select {...form.register("client_id")}>
            <option value="">Select client</option>
            {clients.data?.map((item) => (
              <option key={item.id} value={item.id}>
                {item.display_name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Implementation" error={form.formState.errors.implementation_id?.message}>
          <select {...form.register("implementation_id")} disabled={!selectedClient}>
            <option value="">Select implementation</option>
            {implementations.data?.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Vendor code" error={form.formState.errors.code?.message}>
          <input {...form.register("code")} />
        </Field>
        <Field label="Status">
          <select {...form.register("status")}>
            <option>ACTIVE</option>
            <option>INACTIVE</option>
          </select>
        </Field>
        <Field label="Legal name" error={form.formState.errors.legal_name?.message}>
          <input {...form.register("legal_name")} />
        </Field>
        <Field label="Trading name">
          <input {...form.register("trading_name")} />
        </Field>
        <Field label="Vendor type" error={form.formState.errors.vendor_type?.message}>
          <input {...form.register("vendor_type")} />
        </Field>
        <Field label="Website">
          <input {...form.register("website")} type="url" />
        </Field>
        <h2>Registered address</h2>
        <Field label="Address line 1">
          <input {...form.register("address_line1")} />
        </Field>
        <Field label="Address line 2">
          <input {...form.register("address_line2")} />
        </Field>
        <Field label="City">
          <input {...form.register("city")} />
        </Field>
        <Field label="State">
          <input {...form.register("region")} placeholder="NY" maxLength={2} />
        </Field>
        <Field label="ZIP code">
          <input {...form.register("postal_code")} />
        </Field>
        <Field label="Country code">
          <input {...form.register("country")} maxLength={2} />
        </Field>
        <h2>Contacts</h2>
        <Field label="Primary contact name">
          <input {...form.register("primary_contact_name")} />
        </Field>
        <Field label="Primary contact title">
          <input {...form.register("primary_contact_title")} />
        </Field>
        <Field label="Primary contact email">
          <input {...form.register("primary_contact_email")} type="email" />
        </Field>
        <Field label="Primary contact phone">
          <input {...form.register("primary_contact_phone")} />
        </Field>
        <Field label="Technical contact name">
          <input {...form.register("technical_contact_name")} />
        </Field>
        <Field label="Technical contact email">
          <input {...form.register("technical_contact_email")} type="email" />
        </Field>
        <Field label="Technical contact phone">
          <input {...form.register("technical_contact_phone")} />
        </Field>
        <h2>Technology and service</h2>
        <Field label="Products / technologies (comma-separated)">
          <input {...form.register("technology_products_text")} />
        </Field>
        <Field label="Service description">
          <textarea {...form.register("service_description")} />
        </Field>
        <Field label="Integration method">
          <input {...form.register("integration_method")} />
        </Field>
        <Field label="Data access level">
          <input {...form.register("data_access_level")} />
        </Field>
        <h2>Support and contract</h2>
        <Field label="Support tier">
          <input {...form.register("support_tier")} />
        </Field>
        <Field label="Support timezone">
          <input {...form.register("support_timezone")} />
        </Field>
        <Field label="Support hours">
          <input {...form.register("support_hours")} />
        </Field>
        <Field label="Support email">
          <input {...form.register("support_email")} type="email" />
        </Field>
        <Field label="Support phone">
          <input {...form.register("support_phone")} />
        </Field>
        <Field label="Support portal URL">
          <input {...form.register("support_portal_url")} type="url" />
        </Field>
        <Field label="Escalation contact name">
          <input {...form.register("escalation_contact_name")} />
        </Field>
        <Field label="Escalation contact email">
          <input {...form.register("escalation_contact_email")} type="email" />
        </Field>
        <Field label="Escalation contact phone">
          <input {...form.register("escalation_contact_phone")} />
        </Field>
        <Field label="Contract start">
          <input {...form.register("contract_start_date")} type="date" />
        </Field>
        <Field label="Contract end" error={form.formState.errors.contract_end_date?.message}>
          <input {...form.register("contract_end_date")} type="date" />
        </Field>
        <Field label="Notes">
          <textarea {...form.register("notes")} />
        </Field>
        {mutation.error && (
          <p className="error" role="alert">
            {mutation.error.message}
          </p>
        )}
        {mutation.isSuccess && (
          <SuccessMessage text={editingId ? "Vendor updated." : "Vendor onboarded."} />
        )}
        <button disabled={mutation.isPending}>
          {editingId ? "Save vendor" : "Create vendor"}
        </button>
      </form>
      </FeatureDialog>
      <FeatureDialog
        open={activeFeature === "list"}
        title="Current vendors"
        description="Vendors already registered for this workspace."
        onClose={() => setActiveFeature(null)}
      >
        {vendors.isLoading && <p className="muted">Loading vendors…</p>}
        {vendors.error && (
          <p className="error" role="alert">
            {vendors.error.message}
          </p>
        )}
        {!vendors.isLoading && (
          <FeatureManageableRecords
            addLabel="Add vendor"
            onAdd={openCreate}
            onEdit={openEdit}
            onDelete={setPendingDeleteId}
            busyId={deleteMutation.isPending ? pendingDeleteId : null}
            records={vendors.data?.map((item) => ({
              id: item.id,
              title: item.legal_name,
              meta: [
                { label: "Code", value: item.code },
                { label: "Status", value: formatFeatureCode(item.status) },
              ],
            }))}
          />
        )}
      </FeatureDialog>
      <FeatureConfirmDialog
        open={Boolean(pendingDeleteId)}
        title="Delete vendor"
        description={
          pendingDelete
            ? `Remove ${pendingDelete.legal_name} (${pendingDelete.code}) from this workspace?`
            : "Remove this vendor from the workspace?"
        }
        busy={deleteMutation.isPending}
        error={deleteMutation.error?.message}
        onConfirm={() => {
          if (pendingDeleteId) deleteMutation.mutate(pendingDeleteId);
        }}
        onClose={() => {
          if (!deleteMutation.isPending) {
            setPendingDeleteId(null);
            deleteMutation.reset();
          }
        }}
      />
    </OnboardingPage>
  );
}

export function MappingPage() {
  const { session } = useAuth();
  const [activeFeature, setActiveFeature] = useState<string | null>(null);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [pendingProjectDeleteId, setPendingProjectDeleteId] = useState<string | null>(null);
  const [editingAssignmentId, setEditingAssignmentId] = useState<string | null>(null);
  const [pendingAssignmentDeleteId, setPendingAssignmentDeleteId] = useState<string | null>(null);
  const email = session?.email ?? "";
  const queryClient = useQueryClient();
  // PERF-03: skip commercial-graph fetches until a data feature tile is open.
  // P1-6: docs only needs projects — do not pull full chain.
  const needChains = activeFeature === "chains" || activeFeature === "project";
  const needLinks = activeFeature === "links" || activeFeature === "assign";
  const needProject = activeFeature === "project";
  const needAssign = activeFeature === "assign";
  const clients = useQuery({
    queryKey: ["acme-demo", "clients"],
    queryFn: listClients,
    // P0-2: links dialog resolves client names.
    enabled: needChains || needProject || needLinks,
  });
  const implementations = useQuery({
    queryKey: ["acme-demo", "implementations"],
    queryFn: () => listImplementations(),
    enabled: needChains || needProject,
  });
  const vendors = useQuery({
    queryKey: ["acme-demo", "vendors"],
    queryFn: listVendors,
    enabled: needChains || needProject,
  });
  const projects = useQuery({
    queryKey: ["acme-demo", "projects"],
    queryFn: listProjects,
    enabled: needChains || needProject || needAssign || needLinks || activeFeature === "docs",
  });
  const workers = useQuery({
    queryKey: ["acme-demo", "workers"],
    queryFn: listWorkers,
    enabled: needLinks || needAssign,
  });
  const assignments = useQuery({
    queryKey: ["timesheet-assignments", email, session?.tenantSlug],
    queryFn: () => listTimesheetAssignments(email),
    enabled: Boolean(email && session?.tenantSlug) && (needLinks || needAssign),
  });

  const projectForm = useForm<ProjectForm>({
    resolver: zodResolver(projectSchema),
    defaultValues: {
      client_id: "",
      implementation_id: "",
      vendor_id: "",
      status: "PLANNED",
      end_date: "",
      location_type: "REMOTE",
      location_city: "",
      location_country: "US",
      manager_phone: "",
    },
  });
  const selectedClient = useWatch({ control: projectForm.control, name: "client_id" });
  const selectedImplementation = useWatch({
    control: projectForm.control,
    name: "implementation_id",
  });
  const clientImplementations = useQuery({
    queryKey: ["acme-demo", "implementations", selectedClient],
    queryFn: () => listImplementations(selectedClient),
    enabled: needProject && Boolean(selectedClient),
  });
  const eligibleVendors = vendors.data?.filter(
    (vendor) =>
      vendor.client_id === selectedClient && vendor.implementation_id === selectedImplementation,
  );
  const projectFormDefaults: Partial<ProjectForm> = {
    client_id: "",
    implementation_id: "",
    vendor_id: "",
    status: "PLANNED",
    end_date: "",
    location_type: "REMOTE",
    location_city: "",
    location_country: "US",
    manager_phone: "",
  };
  const projectMutation = useMutation({
    mutationFn: (value: ProjectForm) => {
      const payload = {
        ...value,
        technology_stack: value.technology_stack_text
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
        technology_stack_text: undefined,
        end_date: value.end_date || null,
      };
      return editingProjectId
        ? updateProject(editingProjectId, payload)
        : createProject(payload);
    },
    onSuccess: () => {
      projectForm.reset(projectFormDefaults);
      setEditingProjectId(null);
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "projects"] });
      setActiveFeature("chains");
    },
  });
  const deleteProjectMutation = useMutation({
    mutationFn: (id: string) => deleteProject(id),
    onSuccess: () => {
      setPendingProjectDeleteId(null);
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "projects"] });
    },
  });

  const assignmentDefaults: AssignmentForm = {
    worker_id: "",
    project_id: "",
    role_title: "",
    start_date: "",
    end_date: "",
  };
  const assignment = useForm<AssignmentForm>({
    resolver: zodResolver(assignmentSchema),
    defaultValues: assignmentDefaults,
  });
  const selectedWorkerId = useWatch({ control: assignment.control, name: "worker_id" });
  const privateDetails = useQuery({
    queryKey: ["worker-private", selectedWorkerId],
    queryFn: () => getWorkerPrivate(selectedWorkerId),
    enabled: needAssign && Boolean(selectedWorkerId) && !editingAssignmentId,
  });
  useEffect(() => {
    if (editingAssignmentId || !privateDetails.data?.visa_expiry_date) return;
    assignment.setValue("end_date", privateDetails.data.visa_expiry_date.slice(0, 10));
  }, [privateDetails.data, assignment, editingAssignmentId]);
  const assignmentMutation = useMutation({
    mutationFn: (value: AssignmentForm) => {
      const payload = { ...value, end_date: value.end_date || null };
      return editingAssignmentId
        ? updateWorkerAssignment(editingAssignmentId, payload)
        : assignWorker(payload);
    },
    onSuccess: () => {
      assignment.reset(assignmentDefaults);
      setEditingAssignmentId(null);
      queryClient.invalidateQueries({ queryKey: ["timesheet-assignments"] });
      setActiveFeature("links");
    },
  });
  const deleteAssignmentMutation = useMutation({
    mutationFn: (id: string) => deleteWorkerAssignment(id),
    onSuccess: () => {
      setPendingAssignmentDeleteId(null);
      queryClient.invalidateQueries({ queryKey: ["timesheet-assignments"] });
    },
  });

  const pendingProjectDelete = projects.data?.find((item) => item.id === pendingProjectDeleteId);
  const pendingAssignmentDelete = assignments.data?.find(
    (item) => item.id === pendingAssignmentDeleteId,
  );
  const openCreateProject = () => {
    setEditingProjectId(null);
    projectForm.reset(projectFormDefaults);
    projectMutation.reset();
    setActiveFeature("project");
  };
  const openEditProject = (id: string) => {
    const item = projects.data?.find((row) => row.id === id);
    if (!item) return;
    setEditingProjectId(id);
    projectForm.reset(projectToForm(item));
    projectMutation.reset();
    setActiveFeature("project");
  };
  const openCreateAssignment = () => {
    setEditingAssignmentId(null);
    assignment.reset(assignmentDefaults);
    assignmentMutation.reset();
    setActiveFeature("assign");
  };
  const openEditAssignment = (id: string) => {
    const item = assignments.data?.find((row) => row.id === id);
    if (!item) return;
    setEditingAssignmentId(id);
    assignment.reset({
      worker_id: item.worker_id,
      project_id: item.project_id,
      role_title: item.role_title,
      start_date: dateInput(item.start_date),
      end_date: dateInput(item.end_date),
    });
    assignmentMutation.reset();
    setActiveFeature("assign");
  };

  const mappingTiles = useMemo(
    (): FeatureTile[] => [
      {
        id: "guide",
        title: "How mapping works",
        description: "Client → implementation → vendor → project, then worker allocation.",
      },
      {
        id: "chains",
        title: "Project chains",
        description: "Review, edit, or remove commercial project chains.",
        meta: projects.data ? `${projects.data.length} projects` : undefined,
      },
      {
        id: "links",
        title: "Worker links",
        description: "Manage worker ↔ project ↔ client assignments.",
      },
      {
        id: "project",
        title: "Create project",
        description: "Map a new project through the commercial chain.",
      },
      {
        id: "assign",
        title: "Assign worker",
        description: "Link an employee to a project for timesheets.",
      },
      {
        id: "docs",
        title: "Contract documents",
        description: "Upload project contract files.",
      },
    ],
    [projects.data],
  );

  const clientName = (id: string) =>
    clients.data?.find((item) => item.id === id)?.display_name ?? id.slice(0, 8);
  const implementationName = (id: string) =>
    implementations.data?.find((item) => item.id === id)?.name ?? id.slice(0, 8);
  const vendorName = (id: string) =>
    vendors.data?.find((item) => item.id === id)?.legal_name ?? id.slice(0, 8);
  const projectName = (id: string) => {
    const project = projects.data?.find((item) => item.id === id);
    return project ? `${project.name} (${project.code})` : id.slice(0, 8);
  };
  const workerName = (id: string) => {
    const worker = workers.data?.find((item) => item.id === id);
    return worker
      ? `${worker.legal_first_name} ${worker.legal_last_name} (${worker.employee_number})`
      : id.slice(0, 8);
  };

  return (
    <OnboardingPage
      current="mapping"
      title="Mapping"
      subtitle="Choose a mapping feature below to review chains, create projects, assign workers, or attach contracts."
    >
      <FeatureHub
        tiles={mappingTiles}
        activeId={activeFeature}
        onSelect={(id) => {
          if (id === "project") openCreateProject();
          else if (id === "assign") openCreateAssignment();
          else {
            setEditingProjectId(null);
            setEditingAssignmentId(null);
            setActiveFeature(id);
          }
        }}
      />

      <FeatureDialog
        open={activeFeature === "guide"}
        title="How mapping works"
        description="Client → Implementation → Vendor → Project, then Worker → Project (inherits client)."
        onClose={() => setActiveFeature(null)}
      >
        <p className="muted">
          Create masters under Clients, Implementations, and Vendors first when needed.
        </p>
        <p className="feature-dialog-section-label">Related pages</p>
        <FeatureDialogLinks
          links={[
            { to: "/operations/clients", label: "Clients" },
            { to: "/operations/implementations", label: "Implementations" },
            { to: "/operations/vendors", label: "Vendors" },
            { to: "/workforce/employees", label: "Employees" },
          ]}
        />
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "chains"}
        title="Current project chains"
        description="Commercial chains already saved for this workspace."
        onClose={() => setActiveFeature(null)}
        wide
      >
        <p className="muted">Each project inherits its client, implementation, and vendor.</p>
        {projects.isLoading && <p className="muted">Loading projects…</p>}
        {projects.error && (
          <p className="error" role="alert">
            {projects.error.message}
          </p>
        )}
        {!projects.isLoading && (
          <FeatureManageableRecords
            label="Project chains"
            emptyMessage="No projects yet. Add a project to build a chain."
            addLabel="Add project"
            onAdd={openCreateProject}
            onEdit={openEditProject}
            onDelete={setPendingProjectDeleteId}
            busyId={deleteProjectMutation.isPending ? pendingProjectDeleteId : null}
            records={projects.data?.map((project) => ({
              id: project.id,
              title: project.name,
              meta: [
                { label: "Code", value: project.code },
                { label: "Client", value: clientName(project.client_id) },
                {
                  label: "Implementation",
                  value: implementationName(project.implementation_id),
                },
                { label: "Vendor", value: vendorName(project.vendor_id) },
              ],
            }))}
          />
        )}
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "links"}
        title="Worker ↔ project ↔ client"
        description="Active assignments used for timesheet setups."
        onClose={() => setActiveFeature(null)}
        wide
      >
        {assignments.isLoading && <p className="muted">Loading assignments…</p>}
        {assignments.error && (
          <p className="error" role="alert">
            {assignments.error.message}
          </p>
        )}
        {!assignments.isLoading && (
          <FeatureManageableRecords
            label="Assignments"
            emptyMessage="No worker assignments yet. Assign a worker to create one."
            addLabel="Assign worker"
            onAdd={openCreateAssignment}
            onEdit={openEditAssignment}
            onDelete={setPendingAssignmentDeleteId}
            busyId={deleteAssignmentMutation.isPending ? pendingAssignmentDeleteId : null}
            records={assignments.data?.map((row) => ({
              id: row.id,
              title: workerName(row.worker_id),
              meta: [
                { label: "Project", value: projectName(row.project_id) },
                { label: "Client", value: clientName(row.client_id) },
                { label: "Role", value: row.role_title },
              ],
            }))}
          />
        )}
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "project"}
        title={editingProjectId ? "Edit project" : "Create project"}
        description="Select client → implementation → vendor, then capture delivery details."
        onClose={() => {
          setActiveFeature(null);
          setEditingProjectId(null);
        }}
        wide
      >
      <form
        className="onboarding-stack"
        onSubmit={projectForm.handleSubmit((value) => projectMutation.mutate(value))}
      >
        <FormSection
          title="Commercial mapping"
          description="Build the client → implementation → vendor → project chain."
        >
          <Field label="Client">
            <select {...projectForm.register("client_id")}>
              <option value="">Select client</option>
              {clients.data?.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.display_name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Implementation">
            <select {...projectForm.register("implementation_id")} disabled={!selectedClient}>
              <option value="">Select implementation</option>
              {clientImplementations.data?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Vendor">
            <select
              {...projectForm.register("vendor_id")}
              disabled={!selectedImplementation}
            >
              <option value="">Select vendor</option>
              {eligibleVendors?.map((vendor) => (
                <option key={vendor.id} value={vendor.id}>
                  {vendor.legal_name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Project code">
            <input {...projectForm.register("code")} />
          </Field>
          <Field label="Name">
            <input {...projectForm.register("name")} />
          </Field>
          <Field label="Status">
            <select {...projectForm.register("status")}>
              <option value="PLANNED">Planned</option>
              <option value="ACTIVE">Active</option>
              <option value="ON_HOLD">On hold</option>
              <option value="COMPLETED">Completed</option>
            </select>
          </Field>
          <Field label="Description">
            <textarea {...projectForm.register("description")} rows={3} />
          </Field>
          <Field label="Technology stack (comma-separated)">
            <input {...projectForm.register("technology_stack_text")} />
          </Field>
          <Field label="Start date">
            <input {...projectForm.register("start_date")} type="date" />
          </Field>
          <Field label="End date" error={projectForm.formState.errors.end_date?.message}>
            <input {...projectForm.register("end_date")} type="date" />
          </Field>
          <Field label="Location type">
            <select {...projectForm.register("location_type")}>
              <option value="REMOTE">Remote</option>
              <option value="HYBRID">Hybrid</option>
              <option value="ONSITE">Onsite</option>
            </select>
          </Field>
          <Field
            label="Location city"
            error={projectForm.formState.errors.location_city?.message}
          >
            <input {...projectForm.register("location_city")} />
          </Field>
          <Field label="Location country (ISO-2)">
            <input {...projectForm.register("location_country")} maxLength={2} />
          </Field>
          <Field label="Project manager name">
            <input {...projectForm.register("manager_name")} />
          </Field>
          <Field label="Project manager email">
            <input {...projectForm.register("manager_email")} type="email" />
          </Field>
          <Field label="Project manager phone">
            <input {...projectForm.register("manager_phone")} />
          </Field>
        </FormSection>
        <div className="card form-actions">
          {projectMutation.error && (
            <p className="error" role="alert">
              {projectMutation.error.message}
            </p>
          )}
          {projectMutation.isSuccess && (
            <SuccessMessage
              text={editingProjectId ? "Project updated." : "Project mapped and saved."}
            />
          )}
          {projectMutation.error && (
            <p className="error" role="alert">
              {projectMutation.error.message}
            </p>
          )}
          <button type="submit" disabled={projectMutation.isPending}>
            {projectMutation.isPending
              ? "Saving project…"
              : editingProjectId
                ? "Save project"
                : "Save project mapping"}
          </button>
        </div>
      </form>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "assign"}
        title={editingAssignmentId ? "Edit worker assignment" : "Assign worker to project"}
        description="Link an employee to a project. The assignment stores worker → project → client for timesheet setups. Visa expiry is suggested as the end date when available."
        onClose={() => {
          setActiveFeature(null);
          setEditingAssignmentId(null);
        }}
        wide
      >
      <form
        className="assignment-card"
        onSubmit={assignment.handleSubmit((value) => assignmentMutation.mutate(value))}
      >
        <div className="form-grid">
          <Field label="Employee">
            <select {...assignment.register("worker_id")}>
              <option value="">Select employee</option>
              {workers.data?.map((worker) => (
                <option key={worker.id} value={worker.id}>
                  {worker.legal_first_name} {worker.legal_last_name} ({worker.employee_number})
                </option>
              ))}
            </select>
          </Field>
          {selectedWorkerId && (
            <div className="form-span identity-summary" role="status">
              {privateDetails.isLoading && <p className="muted">Loading identity expiry…</p>}
              {privateDetails.data && (
                <p>
                  Passport expiry:{" "}
                  <strong>{privateDetails.data.passport_expiry_date ?? "Not set"}</strong>
                  {" — "}
                  Visa expiry: <strong>{privateDetails.data.visa_expiry_date ?? "Not set"}</strong>
                </p>
              )}
              {privateDetails.error && (
                <p className="error">{privateDetails.error.message}</p>
              )}
            </div>
          )}
          <Field label="Project">
            <select {...assignment.register("project_id")}>
              <option value="">Select project</option>
              {projects.data?.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name} ({project.code}, {clientName(project.client_id)})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Role title">
            <input {...assignment.register("role_title")} />
          </Field>
          <Field label="Start date">
            <input {...assignment.register("start_date")} type="date" />
          </Field>
          <Field label="End date (from visa expiry when available)">
            <input {...assignment.register("end_date")} type="date" />
          </Field>
        </div>
        <div className="form-actions">
          {assignmentMutation.error && (
            <p className="error" role="alert">
              {assignmentMutation.error.message}
            </p>
          )}
          {assignmentMutation.isSuccess && (
            <SuccessMessage
              text={
                editingAssignmentId
                  ? "Assignment updated."
                  : "Worker mapped to project and client."
              }
            />
          )}
          <button type="submit" disabled={assignmentMutation.isPending}>
            {assignmentMutation.isPending
              ? "Saving…"
              : editingAssignmentId
                ? "Save assignment"
                : "Assign worker"}
          </button>
        </div>
      </form>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "docs"}
        title="Project contract documents"
        description="Attach MSA / PO files to an existing mapped project."
        onClose={() => setActiveFeature(null)}
      >
        <ProjectDocumentUpload projects={projects.data ?? []} />
      </FeatureDialog>

      <FeatureConfirmDialog
        open={Boolean(pendingProjectDeleteId)}
        title="Delete project"
        description={
          pendingProjectDelete
            ? `Remove ${pendingProjectDelete.name} (${pendingProjectDelete.code}) from this workspace?`
            : "Remove this project from the workspace?"
        }
        busy={deleteProjectMutation.isPending}
        error={deleteProjectMutation.error?.message}
        onConfirm={() => {
          if (pendingProjectDeleteId) deleteProjectMutation.mutate(pendingProjectDeleteId);
        }}
        onClose={() => {
          if (!deleteProjectMutation.isPending) {
            setPendingProjectDeleteId(null);
            deleteProjectMutation.reset();
          }
        }}
      />
      <FeatureConfirmDialog
        open={Boolean(pendingAssignmentDeleteId)}
        title="Delete assignment"
        description={
          pendingAssignmentDelete
            ? `Remove assignment for ${workerName(pendingAssignmentDelete.worker_id)} on ${projectName(pendingAssignmentDelete.project_id)}?`
            : "Remove this worker assignment?"
        }
        busy={deleteAssignmentMutation.isPending}
        error={deleteAssignmentMutation.error?.message}
        onConfirm={() => {
          if (pendingAssignmentDeleteId) {
            deleteAssignmentMutation.mutate(pendingAssignmentDeleteId);
          }
        }}
        onClose={() => {
          if (!deleteAssignmentMutation.isPending) {
            setPendingAssignmentDeleteId(null);
            deleteAssignmentMutation.reset();
          }
        }}
      />
    </OnboardingPage>
  );
}

function ProjectDocumentUpload({
  projects,
}: {
  projects: Array<{ id: string; code: string; name: string }>;
}) {
  const [ownerId, setOwnerId] = useState("");
  const [documentType, setDocumentType] = useState("MSA");
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ownerId || !file) {
      setError("Select a project and file.");
      return;
    }
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      await uploadProjectDocument(ownerId, documentType, file);
      setMessage("Document uploaded.");
      setFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setPending(false);
    }
  };

  return (
    <form className="form-grid" onSubmit={onSubmit}>
      <Field label="Project">
        <select value={ownerId} onChange={(event) => setOwnerId(event.target.value)}>
          <option value="">Select project</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name} ({project.code})
            </option>
          ))}
        </select>
      </Field>
      <Field label="Document type">
        <select value={documentType} onChange={(event) => setDocumentType(event.target.value)}>
          <option value="MSA">MSA</option>
          <option value="PO">PO</option>
          <option value="OTHER_CONTRACT">Other contract</option>
        </select>
      </Field>
      <Field label="File">
        <input type="file" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
      </Field>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && <SuccessMessage text={message} />}
      <button type="submit" disabled={pending}>
        {pending ? "Uploading…" : "Upload document"}
      </button>
    </form>
  );
}
