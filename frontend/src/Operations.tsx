import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { useSearchParams } from "react-router";
import { z } from "zod";

import {
  assignWorker,
  createClient,
  createClientWorkerAssociation,
  createEntityMapping,
  createImplementation,
  createProject,
  createProjectPartyLink,
  createVendor,
  deleteClient,
  deleteClientWorkerAssociation,
  deleteEntityMapping,
  deleteImplementation,
  deleteProject,
  deleteProjectPartyLink,
  deleteVendor,
  deleteWorkerAssignment,
  getAssignmentDeleteImpact,
  getProjectDeleteImpact,
  getWorkerPrivate,
  listClientWorkerAssociations,
  listClients,
  listEntityMappings,
  listImplementations,
  listPartyLinksForProject,
  listProjectDocuments,
  listProjects,
  listStaff,
  listTimesheetAssignments,
  listVendors,
  listWorkers,
  updateClient,
  updateClientWorkerAssociation,
  updateEntityMapping,
  updateImplementation,
  updateProject,
  updateProjectPartyLink,
  updateVendor,
  updateWorkerAssignment,
  uploadProjectDocument,
  type Client,
  type EntityMappingType,
  type Implementation,
  type PartyEntityType,
  type PartyPairKind,
  type Project,
  type Vendor,
} from "./api";
import { useAuth } from "./auth";
import {
  FeatureConfirmDialog,
  FeatureDialog,
  FeatureManageableRecords,
  formatFeatureCode,
} from "./FeatureWorkspace";
import { PhoneInput } from "./PhoneInput";
import { formatEin, isValidEin } from "./passwordPolicy";
import { isSavedPhone, phoneRule } from "./phone";
import { canReadPrivateDetails } from "./privateDetails";
import { COUNTRY_OPTIONS, US_STATE_OPTIONS } from "./localeOptions";
import { StoredDocumentList } from "./StoredDocuments";
import { uploadSizeError } from "./uploadLimits";
import { companyWorkerVisible } from "./peopleScope";
import { workerLabel } from "./workerLabel";

const phone = z
  .string()
  .refine((value) => !value || isSavedPhone(value), "Use a valid phone number for the selected country")
  .or(z.literal(""));
const requiredPhone = z
  .string()
  .refine((value) => isSavedPhone(value), "Use a valid phone number for the selected country");
const optionalEmail = z.email().or(z.literal(""));
const optionalUrl = z.url("Enter a complete URL").or(z.literal(""));
const code = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,29}$/, "Use 2–30 letters, numbers, _ or -");
const COUNTRY_DROPDOWN = [
  ...COUNTRY_OPTIONS.filter((option) => option.value === "US"),
  ...COUNTRY_OPTIONS.filter((option) => option.value !== "US"),
];

const addressShape = {
  address_line1: z.string().min(3, "Address line 1 is required"),
  address_line2: z.string(),
  city: z.string().min(2, "City is required"),
  region: z.string().min(1, "State is required"),
  postal_code: z.string().min(2, "ZIP code is required"),
  country: z.string().regex(/^[A-Za-z]{2}$/, "Country is required"),
};

const contactShape = {
  primary_contact_name: z.string().min(2, "Primary contact name is required"),
  primary_contact_title: z.string(),
  primary_contact_email: z.email("Primary contact email is required"),
  primary_contact_phone: requiredPhone,
};

const optionalClientContactShape = {
  primary_contact_name: z
    .string()
    .refine((value) => !value.trim() || value.trim().length >= 2, "Use at least 2 characters"),
  primary_contact_title: z.string(),
  primary_contact_email: z.email("Enter a valid email").or(z.literal("")),
  primary_contact_phone: phone,
};

const clientSchema = z.object({
  code,
  legal_name: z.string().min(2, "Legal name is required"),
  display_name: z.string().min(2).or(z.literal("")),
  status: z.enum(["ACTIVE", "INACTIVE"]),
  industry: z.string(),
  website: optionalUrl,
  tax_identifier: z
    .string()
    .refine((value) => !value.trim() || isValidEin(value), "Enter EIN as XX-XXXXXXX"),
  ...addressShape,
  ...optionalClientContactShape,
  billing_contact_name: z.string(),
  billing_contact_email: z.email().or(z.literal("")),
  notes: z.string().max(4000),
});

const implementationSchema = z
  .object({
    // Empty = independent implementation partner (no owning client).
    client_id: z.uuid("Select a client").or(z.literal("")),
    code,
    name: z.string().min(2),
    description: z.string(),
    status: z.enum(["PLANNED", "IN_PROGRESS", "LIVE", "ON_HOLD", "CLOSED"]),
    technology_stack_text: z.string(),
    hosting_model: z.string(),
    source_control_url: optionalUrl,
    data_classification: z.string(),
    planned_start_date: z.string(),
    target_go_live_date: z.string(),
    project_manager_name: z.string(),
    project_manager_email: optionalEmail,
    project_manager_phone: phone,
    support_model: z.string(),
    support_timezone: z.string(),
    support_hours: z.string(),
    support_email: optionalEmail,
    support_phone: phone,
    escalation_contact_name: z.string(),
    escalation_contact_email: optionalEmail,
    escalation_contact_phone: phone,
    ...addressShape,
    ...contactShape,
  })
  .refine(
    (value) =>
      !value.planned_start_date ||
      !value.target_go_live_date ||
      value.target_go_live_date >= value.planned_start_date,
    { message: "Go-live date cannot precede start date", path: ["target_go_live_date"] },
  );

const VENDOR_TYPE_CHOICES = ["Prime vendor", "Sub vendor"] as const;

const vendorSchema = z
  .object({
    // Empty = independent vendor (no owning client).
    client_id: z.uuid("Select a client").or(z.literal("")),
    // Empty = no implementation linked on the vendor row.
    implementation_id: z.uuid("Select an implementation").or(z.literal("")),
    code,
    legal_name: z.string().min(2, "Vendor manager name is required"),
    trading_name: z.string(),
    vendor_type: z.enum(VENDOR_TYPE_CHOICES, {
      message: "Choose Prime vendor or Sub vendor",
    }),
    status: z.enum(["ACTIVE", "INACTIVE"]),
    website: optionalUrl,
    ...addressShape,
    ...contactShape,
    escalation_contact_name: z.string(),
    escalation_contact_email: optionalEmail,
    escalation_contact_phone: phone,
    accounts_contact_name: z.string().min(2, "Accounts contact name is required"),
    accounts_contact_title: z.string(),
    accounts_contact_email: z.email("Accounts contact email is required"),
    accounts_contact_phone: requiredPhone,
    notes: z.string().max(4000),
  });

const projectSchema = z
  .object({
    // Parties optional — map on Project party map; denormalized for timesheets when set.
    client_id: z.uuid().or(z.literal("")),
    implementation_id: z.uuid().or(z.literal("")),
    vendor_id: z.uuid().or(z.literal("")),
    code: z.string().min(2),
    name: z.string().min(2),
    description: z.string().min(5),
    technology_stack_text: z.string(),
    status: z.enum(["PLANNED", "ACTIVE", "ON_HOLD", "COMPLETED"]),
    start_date: z.string().min(1),
    end_date: z.string().optional().or(z.literal("")),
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
    end_date: z.string().optional().or(z.literal("")),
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
    client_id: item.client_id ?? "",
    code: item.code,
    name: item.name,
    description: blank(item.description),
    status: (item.status as ImplementationForm["status"]) || "PLANNED",
    technology_stack_text: (item.technology_stack ?? []).join(", "),
    hosting_model: blank(item.hosting_model),
    source_control_url: blank(item.source_control_url),
    data_classification: blank(item.data_classification),
    planned_start_date: dateInput(item.planned_start_date),
    target_go_live_date: dateInput(item.target_go_live_date),
    project_manager_name: blank(item.project_manager_name),
    project_manager_email: blank(item.project_manager_email),
    project_manager_phone: blank(item.project_manager_phone),
    support_model: blank(item.support_model),
    support_timezone: blank(item.support_timezone) || "America/New_York",
    support_hours: blank(item.support_hours),
    support_email: blank(item.support_email),
    support_phone: blank(item.support_phone),
    escalation_contact_name: blank(item.escalation_contact_name),
    escalation_contact_email: blank(item.escalation_contact_email),
    escalation_contact_phone: blank(item.escalation_contact_phone),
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
  };
}

function vendorToForm(item: Vendor): VendorForm {
  return {
    client_id: item.client_id ?? "",
    implementation_id: item.implementation_id ?? "",
    code: item.code,
    legal_name: item.legal_name,
    trading_name: blank(item.trading_name),
    vendor_type: VENDOR_TYPE_CHOICES.includes(item.vendor_type as (typeof VENDOR_TYPE_CHOICES)[number])
      ? (item.vendor_type as VendorForm["vendor_type"])
      : ("" as VendorForm["vendor_type"]),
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
    escalation_contact_name: blank(item.escalation_contact_name),
    escalation_contact_email: blank(item.escalation_contact_email),
    escalation_contact_phone: blank(item.escalation_contact_phone),
    accounts_contact_name: blank(item.accounts_contact_name),
    accounts_contact_title: blank(item.accounts_contact_title),
    accounts_contact_email: blank(item.accounts_contact_email),
    accounts_contact_phone: blank(item.accounts_contact_phone),
    notes: blank(item.notes),
  };
}

function projectToForm(item: Project): ProjectForm {
  return {
    client_id: item.client_id ?? "",
    implementation_id: item.implementation_id ?? "",
    vendor_id: item.vendor_id ?? "",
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

function fieldRule(label: string, rule?: string): string {
  if (rule) return rule;
  const plain = label.replace(/\s*\*$/, "").replace(/\s*\(optional\)$/i, "");
  if (/email/i.test(plain)) return "Enter a valid email address.";
  if (/phone/i.test(plain)) return phoneRule();
  if (/website|url/i.test(plain)) return "Enter a complete URL, including https://.";
  if (/ein|tax id/i.test(plain)) return "Enter EIN as XX-XXXXXXX, or leave blank.";
  if (/\*$/.test(label)) return `${plain} is required.`;
  return `Leave ${plain} blank or enter a valid value.`;
}

function Field({
  label,
  error,
  rule,
  children,
}: {
  label: string;
  error?: string;
  rule?: string;
  children: ReactNode;
}) {
  const [focused, setFocused] = useState(false);
  const [left, setLeft] = useState(false);
  return (
    <label
      className="field"
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocused(false);
          setLeft(true);
        }
      }}
    >
      <span>{label}</span>
      {children}
      {focused && <small className="field-hint">{fieldRule(label, rule)}</small>}
      {!focused && (left || error) && error && <small role="alert">{error}</small>}
    </label>
  );
}

function BoundPhoneField({
  label,
  error,
  value,
  onChange,
  onBlur,
  testId,
}: {
  label: string;
  error?: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  testId?: string;
}) {
  return (
    <Field label={label} error={error} rule={phoneRule()}>
      <PhoneInput
        label={label.replace(/\s*\*$/, "").replace(/\s*\(optional\)$/i, "")}
        value={value}
        onChange={onChange}
        onBlur={onBlur}
        testId={testId}
      />
    </Field>
  );
}

function AddressLocaleFields({
  country,
  region,
  countryError,
  regionError,
  onCountryChange,
  onRegionChange,
  countryTestId,
  regionTestId,
}: {
  country: string;
  region: string;
  countryError?: string;
  regionError?: string;
  onCountryChange: (value: string) => void;
  onRegionChange: (value: string) => void;
  countryTestId: string;
  regionTestId: string;
}) {
  const isUnitedStates = country === "US";
  const stateOptions =
    region && !US_STATE_OPTIONS.some((option) => option.value === region)
      ? [{ value: region, label: region }, ...US_STATE_OPTIONS]
      : US_STATE_OPTIONS;
  return (
    <>
      <Field label="State *" error={regionError}>
        {isUnitedStates ? (
          <select
            value={region}
            onChange={(event) => onRegionChange(event.target.value)}
            data-testid={regionTestId}
          >
            <option value="">Select a state</option>
            {stateOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        ) : (
          <input
            value={region}
            onChange={(event) => onRegionChange(event.target.value)}
            data-testid={regionTestId}
          />
        )}
      </Field>
      <Field label="Country *" error={countryError}>
        <select
          value={country}
          onChange={(event) => onCountryChange(event.target.value)}
          data-testid={countryTestId}
        >
          {COUNTRY_DROPDOWN.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
    </>
  );
}

function SuccessMessage({ text }: { text: string }) {
  return (
    <p className="success-note" role="status">
      {text}
    </p>
  );
}

function OnboardingPage({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <div className="page-stack">
      <div className="page-heading">
        <h1>{title}</h1>
        {subtitle ? <p>{subtitle}</p> : null}
      </div>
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
    <div className="gft-surface card form-section">
      <div className="form-section-heading">
        <h2>{title}</h2>
        {description ? <p className="muted">{description}</p> : null}
      </div>
      <div className="form-grid">{children}</div>
    </div>
  );
}

/** Collapsible enrich block — open on edit, closed on quick create. */
function EnrichDetails({
  open,
  summary,
  children,
}: {
  open: boolean;
  summary: string;
  children: ReactNode;
}) {
  return (
    <details className="enrich-details form-span" open={open}>
      <summary>{summary}</summary>
      <div className="form-grid enrich-details-body">{children}</div>
    </details>
  );
}

const clientFormDefaults: Partial<ClientForm> = {
  status: "ACTIVE",
  display_name: "",
  industry: "",
  country: "US",
  address_line1: "",
  address_line2: "",
  city: "",
  region: "",
  postal_code: "",
  website: "",
  tax_identifier: "",
  primary_contact_name: "",
  primary_contact_title: "",
  primary_contact_email: "",
  primary_contact_phone: "",
  billing_contact_name: "",
  billing_contact_email: "",
  notes: "",
};

export function ClientsPage() {
  const queryClient = useQueryClient();
  const [activeFeature, setActiveFeature] = useState<string | null>("list");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  // On-page grid: load the list as soon as Clients is shown.
  const clients = useQuery({
    queryKey: ["acme-demo", "clients"],
    queryFn: listClients,
  });
  const form = useForm<ClientForm>({
    resolver: zodResolver(clientSchema),
    defaultValues: clientFormDefaults,
    mode: "onBlur",
  });
  const clientCountry = useWatch({ control: form.control, name: "country" }) || "US";
  const clientRegion = useWatch({ control: form.control, name: "region" }) || "";
  const mutation = useMutation({
    mutationFn: (value: ClientForm) => {
      const payload = {
        ...value,
        tax_identifier: value.tax_identifier.trim() ? formatEin(value.tax_identifier) : "",
      };
      return editingId ? updateClient(editingId, payload) : createClient(payload);
    },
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
  return (
    <OnboardingPage title="Clients">
      <FeatureDialog
        open={activeFeature === "create"}
        title={editingId ? "Edit client" : "Add client"}
        onClose={() => {
          setActiveFeature("list");
          setEditingId(null);
        }}
        wide
      >
      <form
        className="form-grid"
        onSubmit={form.handleSubmit((value) =>
          mutation.mutate({
            ...value,
            display_name: value.display_name?.trim() || value.legal_name,
          }),
        )}
      >
        <div className="form-section-heading form-span">
          <h2>{editingId ? "Edit client" : "Add client"}</h2>
        </div>
        <Field label="Client code *" error={form.formState.errors.code?.message}>
          <input {...form.register("code")} data-testid="client-code" />
        </Field>
        <Field label="Status">
          <select {...form.register("status")}>
            <option>ACTIVE</option>
            <option>INACTIVE</option>
          </select>
        </Field>
        <Field label="Legal name *" error={form.formState.errors.legal_name?.message}>
          <input {...form.register("legal_name")} data-testid="client-legal-name" />
        </Field>
        <Field label="Display name (optional)" error={form.formState.errors.display_name?.message}>
          <input {...form.register("display_name")} data-testid="client-display-name" />
        </Field>
        <EnrichDetails open summary="More details (address, contacts, EIN)">
          <Field label="Industry (optional)" error={form.formState.errors.industry?.message}>
            <input {...form.register("industry")} />
          </Field>
          <Field label="Website (optional)" error={form.formState.errors.website?.message}>
            <input {...form.register("website")} type="url" />
          </Field>
          <Field label="EIN / tax ID (optional)" error={form.formState.errors.tax_identifier?.message}>
            <input {...form.register("tax_identifier")} data-testid="client-ein" />
          </Field>
          <Field label="Address line 1 *" error={form.formState.errors.address_line1?.message}>
            <input {...form.register("address_line1")} data-testid="client-address-line1" />
          </Field>
          <Field label="Address line 2 (optional)">
            <input {...form.register("address_line2")} data-testid="client-address-line2" />
          </Field>
          <Field label="City *" error={form.formState.errors.city?.message}>
            <input {...form.register("city")} data-testid="client-city" />
          </Field>
          <AddressLocaleFields
            country={clientCountry}
            region={clientRegion}
            countryError={form.formState.errors.country?.message}
            regionError={form.formState.errors.region?.message}
            onCountryChange={(value) => {
              form.setValue("country", value, { shouldValidate: form.formState.isSubmitted });
              form.setValue("region", "", { shouldValidate: form.formState.isSubmitted });
            }}
            onRegionChange={(value) =>
              form.setValue("region", value, { shouldValidate: form.formState.isSubmitted })
            }
            countryTestId="client-country"
            regionTestId="client-region"
          />
          <Field label="ZIP code *" error={form.formState.errors.postal_code?.message}>
            <input {...form.register("postal_code")} data-testid="client-postal-code" />
          </Field>
          <Field
            label="Primary contact name (optional)"
            error={form.formState.errors.primary_contact_name?.message}
            rule="Leave blank or enter at least 2 characters."
          >
            <input {...form.register("primary_contact_name")} data-testid="client-primary-name" />
          </Field>
          <Field label="Primary contact title (optional)">
            <input {...form.register("primary_contact_title")} />
          </Field>
          <Field
            label="Primary contact email (optional)"
            error={form.formState.errors.primary_contact_email?.message}
            rule="Leave blank or enter a valid email address."
          >
            <input
              {...form.register("primary_contact_email")}
              type="email"
              data-testid="client-primary-email"
            />
          </Field>
          <Controller
            name="primary_contact_phone"
            control={form.control}
            render={({ field }) => (
              <BoundPhoneField
                label="Primary contact phone (optional)"
                error={form.formState.errors.primary_contact_phone?.message}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                testId="client-primary-phone"
              />
            )}
          />
          <Field label="Billing contact name (optional)">
            <input {...form.register("billing_contact_name")} />
          </Field>
          <Field
            label="Billing contact email (optional)"
            error={form.formState.errors.billing_contact_email?.message}
          >
            <input {...form.register("billing_contact_email")} type="email" />
          </Field>
          <Field label="Notes (optional)">
            <textarea {...form.register("notes")} />
          </Field>
        </EnrichDetails>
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
        <button disabled={mutation.isPending} data-testid="client-submit">
          {editingId ? "Save client" : "Add client"}
        </button>
      </form>
      </FeatureDialog>
      <div className="feature-onpage-list">
        {clients.isLoading && <p className="muted">Loading clients…</p>}
        {clients.error && (
          <p className="error" role="alert">
            {clients.error.message}
          </p>
        )}
        {!clients.isLoading && (
          <FeatureManageableRecords
            label="Current clients"
            addLabel="Add client"
            onAdd={openCreate}
            onEdit={openEdit}
            onDelete={setPendingDeleteId}
            busyId={deleteMutation.isPending ? pendingDeleteId : null}
            searchPlaceholder="Search clients"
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
      </div>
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
  client_id: "",
  status: "PLANNED",
  description: "",
  technology_stack_text: "",
  hosting_model: "",
  data_classification: "",
  support_model: "",
  support_timezone: "America/New_York",
  support_hours: "",
  project_manager_name: "",
  project_manager_email: "",
  project_manager_phone: "",
  support_email: "",
  support_phone: "",
  escalation_contact_name: "",
  escalation_contact_email: "",
  escalation_contact_phone: "",
  source_control_url: "",
  planned_start_date: "",
  target_go_live_date: "",
  country: "US",
  address_line1: "",
  address_line2: "",
  city: "",
  region: "",
  postal_code: "",
  primary_contact_name: "",
  primary_contact_title: "",
  primary_contact_email: "",
  primary_contact_phone: "",
};

function buildImplementationPayload(value: ImplementationForm) {
  return {
    ...value,
    client_id: value.client_id || null,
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
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeFeature, setActiveFeature] = useState<string | null>("list");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const clients = useQuery({
    queryKey: ["acme-demo", "clients"],
    queryFn: listClients,
    enabled: activeFeature === "create" && Boolean(editingId),
  });
  const implementations = useQuery({
    queryKey: ["acme-demo", "implementations"],
    queryFn: () => listImplementations(),
  });
  const form = useForm<ImplementationForm>({
    resolver: zodResolver(implementationSchema),
    defaultValues: implementationFormDefaults,
    mode: "onBlur",
  });
  const implementationCountry = useWatch({ control: form.control, name: "country" }) || "US";
  const implementationRegion = useWatch({ control: form.control, name: "region" }) || "";
  const mutation = useMutation({
    mutationFn: (value: ImplementationForm) => {
      const payload = buildImplementationPayload(value);
      if (!editingId) {
        // R1: add always saves with no parent. Mapping happens later.
        payload.client_id = null;
      }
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
  useEffect(() => {
    const id = searchParams.get("edit");
    if (!id || !implementations.data?.some((item) => item.id === id)) return;
    openEdit(id);
    setSearchParams({}, { replace: true });
  }, [searchParams, implementations.data, setSearchParams]);
  return (
    <OnboardingPage title="Implementations">
      <FeatureDialog
        open={activeFeature === "create"}
        title={editingId ? "Edit implementation" : "Add implementation"}
        onClose={() => {
          setActiveFeature("list");
          setEditingId(null);
        }}
        wide
      >
      <form
        className="form-grid"
        onSubmit={form.handleSubmit((value) => mutation.mutate(value))}
      >
        <div className="form-section-heading form-span">
          <h2>{editingId ? "Edit implementation" : "Add implementation"}</h2>
        </div>
        {editingId && (
          <Field label="Client (optional)" error={form.formState.errors.client_id?.message}>
            <select {...form.register("client_id")} data-testid="impl-client">
              <option value="">None — independent</option>
              {clients.data?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.display_name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Implementation code *" error={form.formState.errors.code?.message}>
          <input {...form.register("code")} data-testid="impl-code" />
        </Field>
        <Field label="Name *" error={form.formState.errors.name?.message}>
          <input {...form.register("name")} data-testid="impl-name" />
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
        <EnrichDetails
          open
          summary="More details (address, contacts, technology, delivery, support)"
        >
          <Field label="Address line 1 *" error={form.formState.errors.address_line1?.message}>
            <input {...form.register("address_line1")} data-testid="impl-address-line1" />
          </Field>
          <Field label="Address line 2 (optional)">
            <input {...form.register("address_line2")} data-testid="impl-address-line2" />
          </Field>
          <Field label="City *" error={form.formState.errors.city?.message}>
            <input {...form.register("city")} data-testid="impl-city" />
          </Field>
          <AddressLocaleFields
            country={implementationCountry}
            region={implementationRegion}
            countryError={form.formState.errors.country?.message}
            regionError={form.formState.errors.region?.message}
            onCountryChange={(value) => {
              form.setValue("country", value, { shouldValidate: form.formState.isSubmitted });
              form.setValue("region", "", { shouldValidate: form.formState.isSubmitted });
            }}
            onRegionChange={(value) =>
              form.setValue("region", value, { shouldValidate: form.formState.isSubmitted })
            }
            countryTestId="impl-country"
            regionTestId="impl-region"
          />
          <Field label="ZIP code *" error={form.formState.errors.postal_code?.message}>
            <input {...form.register("postal_code")} data-testid="impl-postal-code" />
          </Field>
          <Field
            label="Primary contact name *"
            error={form.formState.errors.primary_contact_name?.message}
          >
            <input {...form.register("primary_contact_name")} data-testid="impl-primary-name" />
          </Field>
          <Field label="Primary contact title (optional)">
            <input {...form.register("primary_contact_title")} />
          </Field>
          <Field
            label="Primary contact email *"
            error={form.formState.errors.primary_contact_email?.message}
          >
            <input
              {...form.register("primary_contact_email")}
              type="email"
              data-testid="impl-primary-email"
            />
          </Field>
          <Controller
            name="primary_contact_phone"
            control={form.control}
            render={({ field }) => (
              <BoundPhoneField
                label="Primary contact phone *"
                error={form.formState.errors.primary_contact_phone?.message}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                testId="impl-primary-phone"
              />
            )}
          />
          <Field label="Description (optional)" error={form.formState.errors.description?.message}>
            <textarea {...form.register("description")} />
          </Field>
          <Field label="Planned start (optional)">
            <input {...form.register("planned_start_date")} type="date" />
          </Field>
          <Field label="Target go-live (optional)" error={form.formState.errors.target_go_live_date?.message}>
            <input {...form.register("target_go_live_date")} type="date" />
          </Field>
          <Field label="Technology stack (comma-separated, optional)">
            <input {...form.register("technology_stack_text")} />
          </Field>
          <Field label="Hosting model (optional)">
            <input {...form.register("hosting_model")} />
          </Field>
          <Field label="Source control URL (optional)">
            <input {...form.register("source_control_url")} type="url" />
          </Field>
          <Field label="Data classification (optional)">
            <input {...form.register("data_classification")} />
          </Field>
          <Field label="Project manager name (optional)">
            <input {...form.register("project_manager_name")} />
          </Field>
          <Field label="Project manager email (optional)">
            <input {...form.register("project_manager_email")} type="email" data-testid="impl-pm-email" />
          </Field>
          <Controller
            name="project_manager_phone"
            control={form.control}
            render={({ field }) => (
              <BoundPhoneField
                label="Project manager phone (optional)"
                error={form.formState.errors.project_manager_phone?.message}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
              />
            )}
          />
          <Field label="Support model (optional)">
            <input {...form.register("support_model")} />
          </Field>
          <Field label="Support timezone (optional)">
            <input {...form.register("support_timezone")} />
          </Field>
          <Field label="Support hours (optional)">
            <input {...form.register("support_hours")} />
          </Field>
          <Field label="Support email (optional)">
            <input {...form.register("support_email")} type="email" data-testid="impl-support-email" />
          </Field>
          <Controller
            name="support_phone"
            control={form.control}
            render={({ field }) => (
              <BoundPhoneField
                label="Support phone (optional)"
                error={form.formState.errors.support_phone?.message}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
              />
            )}
          />
          <Field label="Escalation contact name (optional)">
            <input {...form.register("escalation_contact_name")} />
          </Field>
          <Field label="Escalation contact email (optional)">
            <input
              {...form.register("escalation_contact_email")}
              type="email"
              data-testid="impl-escalation-email"
            />
          </Field>
          <Controller
            name="escalation_contact_phone"
            control={form.control}
            render={({ field }) => (
              <BoundPhoneField
                label="Escalation contact phone (optional)"
                error={form.formState.errors.escalation_contact_phone?.message}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
              />
            )}
          />
        </EnrichDetails>
        {form.formState.isSubmitted && Object.keys(form.formState.errors).length > 0 && (
          <p className="error form-span" role="alert">
            Fix the highlighted fields before saving the implementation.
          </p>
        )}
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
        <button disabled={mutation.isPending} data-testid="impl-submit">
          {editingId ? "Save implementation" : "Add implementation"}
        </button>
      </form>
      </FeatureDialog>
      <div className="feature-onpage-list">
        {implementations.isLoading && <p className="muted">Loading implementations…</p>}
        {implementations.error && (
          <p className="error" role="alert">
            {implementations.error.message}
          </p>
        )}
        {!implementations.isLoading && (
          <FeatureManageableRecords
            label="Current implementations"
            addLabel="Add implementation"
            onAdd={openCreate}
            onEdit={openEdit}
            onDelete={setPendingDeleteId}
            busyId={deleteMutation.isPending ? pendingDeleteId : null}
            searchPlaceholder="Search implementations"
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
      </div>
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
  client_id: "",
  status: "ACTIVE",
  implementation_id: "",
  vendor_type: "" as VendorForm["vendor_type"],
  country: "US",
  address_line1: "",
  address_line2: "",
  city: "",
  region: "",
  postal_code: "",
  website: "",
  trading_name: "",
  primary_contact_name: "",
  primary_contact_title: "",
  primary_contact_email: "",
  primary_contact_phone: "",
  escalation_contact_name: "",
  escalation_contact_email: "",
  escalation_contact_phone: "",
  accounts_contact_name: "",
  accounts_contact_title: "",
  accounts_contact_email: "",
  accounts_contact_phone: "",
  notes: "",
};

function buildVendorPayload(value: VendorForm) {
  return {
    ...value,
    client_id: value.client_id || null,
    // Chain FK still needs matching client when an implementation is linked.
    implementation_id: value.client_id ? value.implementation_id || null : null,
  };
}

export function VendorsPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeFeature, setActiveFeature] = useState<string | null>("list");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const clients = useQuery({
    queryKey: ["acme-demo", "clients"],
    queryFn: listClients,
    enabled: activeFeature === "create" && Boolean(editingId),
  });
  const form = useForm<VendorForm>({
    resolver: zodResolver(vendorSchema),
    defaultValues: vendorFormDefaults,
    mode: "onBlur",
  });
  const selectedClient = useWatch({ control: form.control, name: "client_id" });
  const vendorCountry = useWatch({ control: form.control, name: "country" }) || "US";
  const vendorRegion = useWatch({ control: form.control, name: "region" }) || "";
  const implementations = useQuery({
    queryKey: ["acme-demo", "implementations", selectedClient || "all"],
    queryFn: () => listImplementations(selectedClient || undefined),
    enabled: activeFeature === "create" && Boolean(editingId) && Boolean(selectedClient),
  });
  const vendors = useQuery({
    queryKey: ["acme-demo", "vendors"],
    queryFn: listVendors,
  });
  const mutation = useMutation({
    mutationFn: (value: VendorForm) => {
      const payload = buildVendorPayload(value);
      if (!editingId) {
        // R2: add always saves with no parent. Mapping happens later.
        payload.client_id = null;
        payload.implementation_id = null;
      }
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
  const editingVendor = vendors.data?.find((item) => item.id === editingId);
  const storedVendorType = editingVendor?.vendor_type ?? "";
  const storedTypeNeedsChoice =
    Boolean(editingId) &&
    storedVendorType !== "Prime vendor" &&
    storedVendorType !== "Sub vendor";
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
  useEffect(() => {
    const id = searchParams.get("edit");
    if (!id || !vendors.data?.some((item) => item.id === id)) return;
    openEdit(id);
    setSearchParams({}, { replace: true });
  }, [searchParams, vendors.data, setSearchParams]);
  return (
    <OnboardingPage title="Vendors">
      <FeatureDialog
        open={activeFeature === "create"}
        title={editingId ? "Edit vendor" : "Add vendor"}
        onClose={() => {
          setActiveFeature("list");
          setEditingId(null);
        }}
        wide
      >
      <form
        className="form-grid"
        onSubmit={form.handleSubmit((value) => mutation.mutate(value))}
      >
        <div className="form-section-heading form-span">
          <h2>{editingId ? "Edit vendor" : "Add vendor"}</h2>
        </div>
        {editingId && (
          <>
            <Field label="Client (optional)" error={form.formState.errors.client_id?.message}>
              <select
                {...form.register("client_id", {
                  onChange: (event) => {
                    if (!event.target.value) {
                      form.setValue("implementation_id", "");
                    }
                  },
                })}
                data-testid="vendor-client"
              >
                <option value="">None — independent</option>
                {clients.data?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.display_name}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Implementation (optional)"
              error={form.formState.errors.implementation_id?.message}
            >
              <select {...form.register("implementation_id")} disabled={!selectedClient}>
                <option value="">
                  {selectedClient ? "None — no implementation" : "Select a client first (or leave none)"}
                </option>
                {implementations.data?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </Field>
          </>
        )}
        <Field label="Vendor code *" error={form.formState.errors.code?.message}>
          <input {...form.register("code")} data-testid="vendor-code" />
        </Field>
        <Field label="Status">
          <select {...form.register("status")}>
            <option>ACTIVE</option>
            <option>INACTIVE</option>
          </select>
        </Field>
        <Field label="Type of vendor *" error={form.formState.errors.vendor_type?.message}>
          <select {...form.register("vendor_type")} data-testid="vendor-type">
            <option value="">Choose Prime vendor or Sub vendor</option>
            <option value="Prime vendor">Prime vendor</option>
            <option value="Sub vendor">Sub vendor</option>
          </select>
        </Field>
        {storedTypeNeedsChoice && (
          <p className="muted form-span">
            Current type: {storedVendorType || "None"}. Choose Prime vendor or Sub vendor before saving.
          </p>
        )}
        <div className="form-section-heading form-span">
          <h3>Vendor manager</h3>
        </div>
        <Field label="Vendor manager name *" error={form.formState.errors.legal_name?.message}>
          <input {...form.register("legal_name")} data-testid="vendor-legal-name" />
        </Field>
        <Field
          label="Point of contact name *"
          error={form.formState.errors.primary_contact_name?.message}
        >
          <input {...form.register("primary_contact_name")} data-testid="vendor-primary-name" />
        </Field>
        <Field label="Point of contact title (optional)">
          <input {...form.register("primary_contact_title")} />
        </Field>
        <Field
          label="Point of contact email *"
          error={form.formState.errors.primary_contact_email?.message}
        >
          <input
            {...form.register("primary_contact_email")}
            type="email"
            data-testid="vendor-primary-email"
          />
        </Field>
        <Controller
          name="primary_contact_phone"
          control={form.control}
          render={({ field }) => (
            <BoundPhoneField
              label="Point of contact phone *"
              error={form.formState.errors.primary_contact_phone?.message}
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              testId="vendor-primary-phone"
            />
          )}
        />
        <EnrichDetails
          open
          summary="More details (address)"
        >
          <Field label="Trading name (optional)">
            <input {...form.register("trading_name")} data-testid="vendor-trading-name" />
          </Field>
          <Field label="Website (optional)">
            <input {...form.register("website")} type="url" data-testid="vendor-website" />
          </Field>
          <Field label="Address line 1 *" error={form.formState.errors.address_line1?.message}>
            <input {...form.register("address_line1")} data-testid="vendor-address-line1" />
          </Field>
          <Field label="Address line 2 (optional)">
            <input {...form.register("address_line2")} />
          </Field>
          <Field label="City *" error={form.formState.errors.city?.message}>
            <input {...form.register("city")} data-testid="vendor-city" />
          </Field>
          <AddressLocaleFields
            country={vendorCountry}
            region={vendorRegion}
            countryError={form.formState.errors.country?.message}
            regionError={form.formState.errors.region?.message}
            onCountryChange={(value) => {
              form.setValue("country", value, { shouldValidate: form.formState.isSubmitted });
              form.setValue("region", "", { shouldValidate: form.formState.isSubmitted });
            }}
            onRegionChange={(value) =>
              form.setValue("region", value, { shouldValidate: form.formState.isSubmitted })
            }
            countryTestId="vendor-country"
            regionTestId="vendor-region"
          />
          <Field label="ZIP code *" error={form.formState.errors.postal_code?.message}>
            <input {...form.register("postal_code")} data-testid="vendor-postal-code" />
          </Field>
        </EnrichDetails>
        <div className="form-section-heading form-span">
          <h3>Vendor contact and point of contact</h3>
        </div>
        <Field label="Vendor contact name">
          <input {...form.register("escalation_contact_name")} data-testid="vendor-contact-name" />
        </Field>
        <Field label="Vendor contact email">
          <input {...form.register("escalation_contact_email")} type="email" />
        </Field>
        <Controller
          name="escalation_contact_phone"
          control={form.control}
          render={({ field }) => (
            <BoundPhoneField
              label="Vendor contact phone"
              error={form.formState.errors.escalation_contact_phone?.message}
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
            />
          )}
        />
        <div className="form-section-heading form-span">
          <h3>Vendor accounts and point of contact</h3>
        </div>
        <Field
          label="Accounts contact name *"
          error={form.formState.errors.accounts_contact_name?.message}
        >
          <input {...form.register("accounts_contact_name")} data-testid="vendor-accounts-name" />
        </Field>
        <Field label="Accounts contact title (optional)">
          <input {...form.register("accounts_contact_title")} />
        </Field>
        <Field
          label="Accounts contact email *"
          error={form.formState.errors.accounts_contact_email?.message}
        >
          <input
            {...form.register("accounts_contact_email")}
            type="email"
            data-testid="vendor-accounts-email"
          />
        </Field>
        <Controller
          name="accounts_contact_phone"
          control={form.control}
          render={({ field }) => (
            <BoundPhoneField
              label="Accounts contact phone *"
              error={form.formState.errors.accounts_contact_phone?.message}
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              testId="vendor-accounts-phone"
            />
          )}
        />
        <Field label="Notes">
          <textarea {...form.register("notes")} />
        </Field>
        {form.formState.isSubmitted && Object.keys(form.formState.errors).length > 0 && (
          <p className="error form-span" role="alert">
            Fix the highlighted fields before saving the vendor.
          </p>
        )}
        {mutation.error && (
          <p className="error" role="alert">
            {mutation.error.message}
          </p>
        )}
        {mutation.isSuccess && (
          <SuccessMessage text={editingId ? "Vendor updated." : "Vendor onboarded."} />
        )}
        <button disabled={mutation.isPending} data-testid="vendor-submit">
          {editingId ? "Save vendor" : "Add vendor"}
        </button>
      </form>
      </FeatureDialog>
      <div className="feature-onpage-list">
        {vendors.isLoading && <p className="muted">Loading vendors…</p>}
        {vendors.error && (
          <p className="error" role="alert">
            {vendors.error.message}
          </p>
        )}
        {!vendors.isLoading && (
          <FeatureManageableRecords
            label="Current vendors"
            addLabel="Add vendor"
            onAdd={openCreate}
            onEdit={openEdit}
            onDelete={setPendingDeleteId}
            busyId={deleteMutation.isPending ? pendingDeleteId : null}
            searchPlaceholder="Search vendors"
            records={vendors.data?.map((item) => ({
              id: item.id,
              title: item.legal_name,
              meta: [
                { label: "Code", value: item.code },
                { label: "Type", value: item.vendor_type || "—" },
                { label: "Status", value: formatFeatureCode(item.status) },
              ],
            }))}
          />
        )}
      </div>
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
  const canReadPrivate = canReadPrivateDetails(session);
  const [searchParams] = useSearchParams();
  const requestedFeature = searchParams.get("feature");
  const [activeFeature, setActiveFeature] = useState<string | null>(
    requestedFeature && requestedFeature !== "guide" ? requestedFeature : null,
  );
  useEffect(() => {
    const feature = searchParams.get("feature");
    if (feature && feature !== "guide") setActiveFeature(feature);
  }, [searchParams]);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [pendingProjectDeleteId, setPendingProjectDeleteId] = useState<string | null>(null);
  const [editingAssignmentId, setEditingAssignmentId] = useState<string | null>(null);
  const [pendingAssignmentDeleteId, setPendingAssignmentDeleteId] = useState<string | null>(null);
  const [pendingAssocDeleteId, setPendingAssocDeleteId] = useState<string | null>(null);
  const [pendingEdgeDeleteId, setPendingEdgeDeleteId] = useState<string | null>(null);
  const [pendingPartyLinkDeleteId, setPendingPartyLinkDeleteId] = useState<string | null>(null);
  const [editingAssocId, setEditingAssocId] = useState<string | null>(null);
  const [editingPartyLinkId, setEditingPartyLinkId] = useState<string | null>(null);
  const [editingEdgeId, setEditingEdgeId] = useState<string | null>(null);
  const [partyProjectId, setPartyProjectId] = useState("");
  const [partyForm, setPartyForm] = useState({
    pair_kind: "CLIENT_VENDOR" as PartyPairKind,
    a_id: "",
    b_id: "",
    is_primary: true,
    notes: "",
  });
  const email = session?.email ?? "";
  const queryClient = useQueryClient();
  // PERF-03: skip commercial-graph fetches until a data feature tile is open.
  // P1-6: docs only needs projects — do not pull full chain.
  const needChains = activeFeature === "chains" || activeFeature === "project";
  const needLinks = activeFeature === "links" || activeFeature === "assign";
  const needProject = activeFeature === "project";
  const needAssign = activeFeature === "assign";
  const needTrackImpl = activeFeature === "track-impl";
  const needTrackVendor = activeFeature === "track-vendor";
  const needTrackWorker = activeFeature === "track-worker";
  const needProjectEdges = activeFeature === "project-edges";
  const needPartyMap = activeFeature === "party-map";
  const clients = useQuery({
    queryKey: ["acme-demo", "clients"],
    queryFn: listClients,
    // P0-2: links dialog resolves client names.
    enabled:
      needChains ||
      needProject ||
      needLinks ||
      needTrackImpl ||
      needTrackVendor ||
      needTrackWorker ||
      needProjectEdges ||
      needPartyMap,
  });
  const implementations = useQuery({
    queryKey: ["acme-demo", "implementations"],
    queryFn: () => listImplementations(),
    enabled: needChains || needProject || needTrackImpl || needProjectEdges || needPartyMap,
  });
  const vendors = useQuery({
    queryKey: ["acme-demo", "vendors"],
    queryFn: listVendors,
    enabled: needChains || needProject || needTrackVendor || needProjectEdges || needPartyMap,
  });
  const projects = useQuery({
    queryKey: ["acme-demo", "projects"],
    queryFn: listProjects,
    enabled:
      needChains ||
      needProject ||
      needAssign ||
      needLinks ||
      needProjectEdges ||
      needPartyMap ||
      activeFeature === "docs",
  });
  const workers = useQuery({
    queryKey: ["acme-demo", "workers"],
    queryFn: listWorkers,
    enabled: needLinks || needAssign || needTrackWorker || needProjectEdges,
  });
  const staff = useQuery({
    queryKey: ["staff", email, session?.tenantSlug],
    queryFn: () => listStaff(email),
    enabled:
      Boolean(email && session?.tenantSlug) &&
      (needLinks || needAssign || needTrackWorker || needProjectEdges),
  });
  const assignments = useQuery({
    queryKey: ["timesheet-assignments", email, session?.tenantSlug],
    queryFn: () => listTimesheetAssignments(email),
    enabled: Boolean(email && session?.tenantSlug) && (needLinks || needAssign),
  });
  const personNoun = workerLabel();
  const PersonNoun = workerLabel(undefined, { capitalize: true });
  const associations = useQuery({
    queryKey: ["client-worker-associations", session?.tenantSlug],
    queryFn: () => listClientWorkerAssociations(),
    enabled: needTrackWorker,
  });
  const entityMappings = useQuery({
    queryKey: ["entity-mappings", session?.tenantSlug],
    queryFn: () => listEntityMappings(),
    enabled: needProjectEdges || needTrackImpl || needTrackVendor,
  });
  const [assocForm, setAssocForm] = useState({
    client_id: "",
    worker_id: "",
    association_kind: "WORK" as "WORK" | "LEAVE",
    status: "ACTIVE" as "ACTIVE" | "LEFT" | "ON_LEAVE",
    start_date: "",
    end_date: "",
    leave_reason: "",
    notes: "",
  });
  const [edgeForm, setEdgeForm] = useState({
    source_type: "CLIENT" as EntityMappingType,
    source_id: "",
    target_type: "VENDOR" as EntityMappingType,
    target_id: "",
    mapping_track: "PROJECT_LINK" as
      | "CLIENT_IMPLEMENTATION"
      | "CLIENT_VENDOR"
      | "CLIENT_WORKER"
      | "PROJECT_LINK",
    project_id: "",
    notes: "",
  });
  const assocMutation = useMutation({
    mutationFn: () => {
      const payload = {
        ...assocForm,
        end_date: assocForm.end_date || null,
        leave_reason: assocForm.leave_reason || null,
        notes: assocForm.notes || null,
      };
      return editingAssocId
        ? updateClientWorkerAssociation(editingAssocId, payload)
        : createClientWorkerAssociation(payload);
    },
    onSuccess: () => {
      setEditingAssocId(null);
      setAssocForm({
        client_id: "",
        worker_id: "",
        association_kind: "WORK",
        status: "ACTIVE",
        start_date: "",
        end_date: "",
        leave_reason: "",
        notes: "",
      });
      queryClient.invalidateQueries({ queryKey: ["client-worker-associations"] });
    },
  });
  const deleteAssocMutation = useMutation({
    mutationFn: (id: string) => deleteClientWorkerAssociation(id),
    onSuccess: () => {
      setPendingAssocDeleteId(null);
      queryClient.invalidateQueries({ queryKey: ["client-worker-associations"] });
    },
  });
  const edgeMutation = useMutation({
    mutationFn: () => {
      const payload = {
        ...edgeForm,
        project_id: edgeForm.project_id || null,
        notes: edgeForm.notes || null,
      };
      return editingEdgeId ? updateEntityMapping(editingEdgeId, payload) : createEntityMapping(payload);
    },
    onSuccess: () => {
      setEditingEdgeId(null);
      setEdgeForm({
        source_type: "CLIENT",
        source_id: "",
        target_type: "VENDOR",
        target_id: "",
        mapping_track: "PROJECT_LINK",
        project_id: "",
        notes: "",
      });
      queryClient.invalidateQueries({ queryKey: ["entity-mappings"] });
    },
  });
  const deleteEdgeMutation = useMutation({
    mutationFn: (id: string) => deleteEntityMapping(id),
    onSuccess: () => {
      setPendingEdgeDeleteId(null);
      queryClient.invalidateQueries({ queryKey: ["entity-mappings"] });
    },
  });
  const projectForm = useForm<ProjectForm>({
    resolver: zodResolver(projectSchema),
    mode: "onBlur",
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
        client_id: value.client_id || null,
        implementation_id: value.implementation_id || null,
        vendor_id: value.vendor_id || null,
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
      queryClient.invalidateQueries({ queryKey: ["project-party-links"] });
      setActiveFeature("chains");
    },
  });
  const partyLinks = useQuery({
    queryKey: ["project-party-links", partyProjectId],
    queryFn: () => listPartyLinksForProject(partyProjectId),
    enabled: needPartyMap && Boolean(partyProjectId),
  });
  const partyPairTypes = (kind: PartyPairKind): [PartyEntityType, PartyEntityType] => {
    if (kind === "CLIENT_VENDOR") return ["CLIENT", "VENDOR"];
    if (kind === "CLIENT_IMPLEMENTATION") return ["CLIENT", "IMPLEMENTATION"];
    return ["IMPLEMENTATION", "VENDOR"];
  };
  const partyMutation = useMutation({
    mutationFn: () => {
      const [aType, bType] = partyPairTypes(partyForm.pair_kind);
      const payload = {
        pair_kind: partyForm.pair_kind,
        a_type: aType,
        a_id: partyForm.a_id,
        b_type: bType,
        b_id: partyForm.b_id,
        is_primary: partyForm.is_primary,
        notes: partyForm.notes || null,
      };
      return editingPartyLinkId
        ? updateProjectPartyLink(editingPartyLinkId, payload)
        : createProjectPartyLink(partyProjectId, payload);
    },
    onSuccess: () => {
      setEditingPartyLinkId(null);
      setPartyForm((current) => ({ ...current, a_id: "", b_id: "", notes: "" }));
      queryClient.invalidateQueries({ queryKey: ["project-party-links"] });
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "projects"] });
    },
  });
  const deletePartyMutation = useMutation({
    mutationFn: (id: string) => deleteProjectPartyLink(id),
    onSuccess: () => {
      setPendingPartyLinkDeleteId(null);
      queryClient.invalidateQueries({ queryKey: ["project-party-links"] });
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "projects"] });
    },
  });
  const deleteProjectMutation = useMutation({
    mutationFn: (id: string) => deleteProject(id),
    onSuccess: () => {
      setPendingProjectDeleteId(null);
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "projects"] });
      queryClient.invalidateQueries({ queryKey: ["project-party-links"] });
      queryClient.invalidateQueries({ queryKey: ["timesheet-assignments"] });
      queryClient.invalidateQueries({ queryKey: ["timesheet-setups"] });
      queryClient.invalidateQueries({ queryKey: ["timesheets"] });
    },
  });
  const projectDeleteImpact = useQuery({
    queryKey: ["project-delete-impact", pendingProjectDeleteId],
    queryFn: () => getProjectDeleteImpact(pendingProjectDeleteId!),
    enabled: Boolean(pendingProjectDeleteId),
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
    enabled:
      canReadPrivate && needAssign && Boolean(selectedWorkerId) && !editingAssignmentId,
  });
  const privateData = canReadPrivate ? privateDetails.data : undefined;
  useEffect(() => {
    if (editingAssignmentId || !privateData?.visa_expiry_date) return;
    assignment.setValue("end_date", privateData.visa_expiry_date.slice(0, 10));
  }, [privateData, assignment, editingAssignmentId]);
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
      queryClient.invalidateQueries({ queryKey: ["timesheet-setups"] });
      queryClient.invalidateQueries({ queryKey: ["timesheets"] });
    },
  });
  const assignmentDeleteImpact = useQuery({
    queryKey: ["assignment-delete-impact", pendingAssignmentDeleteId],
    queryFn: () => getAssignmentDeleteImpact(pendingAssignmentDeleteId!),
    enabled: Boolean(pendingAssignmentDeleteId),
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

  const mappingFeatures = useMemo(
    () => [
      { id: "party-map", title: "Project party map" },
      { id: "track-impl", title: "Client → implementation" },
      { id: "track-vendor", title: "Client → vendor" },
      { id: "track-worker", title: `Client → ${personNoun}` },
      { id: "project-edges", title: "Advanced entity edges" },
      { id: "chains", title: "Project parties (legacy)" },
      { id: "links", title: `${PersonNoun} project links` },
      { id: "docs", title: "Contract documents" },
    ],
    [personNoun, PersonNoun],
  );
  const closeMappingFeature = () => {
    setEditingProjectId(null);
    setEditingAssignmentId(null);
    setEditingAssocId(null);
    setActiveFeature(null);
  };

  const clientName = (id: string | null | undefined) => {
    if (!id) return "—";
    return clients.data?.find((item) => item.id === id)?.display_name ?? id.slice(0, 8);
  };
  const implementationName = (id: string | null | undefined) => {
    if (!id) return "—";
    return implementations.data?.find((item) => item.id === id)?.name ?? id.slice(0, 8);
  };
  const vendorName = (id: string | null | undefined) => {
    if (!id) return "—";
    return vendors.data?.find((item) => item.id === id)?.legal_name ?? id.slice(0, 8);
  };
  const edgeEntityLabel = (type: string, id: string) => {
    if (type === "CLIENT") return clientName(id);
    if (type === "IMPLEMENTATION") return implementationName(id);
    if (type === "VENDOR") return vendorName(id);
    if (type === "WORKER") return workerName(id);
    if (type === "PROJECT") return projectName(id);
    return id.slice(0, 8);
  };
  const partyTypeLabel = (type: string) => {
    if (type === "CLIENT") return "Client";
    if (type === "VENDOR") return "Vendor";
    if (type === "IMPLEMENTATION") return "Implementation";
    if (type === "WORKER") return "Consultant";
    if (type === "PROJECT") return "Project";
    return type;
  };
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

  const edgeEntityOptions = (type: EntityMappingType) => {
    if (type === "CLIENT") {
      return (clients.data ?? []).map((item) => ({
        id: item.id,
        label: item.display_name,
      }));
    }
    if (type === "IMPLEMENTATION") {
      return (implementations.data ?? []).map((item) => ({
        id: item.id,
        label: item.name,
      }));
    }
    if (type === "VENDOR") {
      return (vendors.data ?? []).map((item) => ({
        id: item.id,
        label: item.legal_name,
      }));
    }
    if (type === "WORKER") {
      return (workers.data ?? [])
        .filter((item) => companyWorkerVisible(item, staff.data))
        .map((item) => ({
          id: item.id,
          label: `${item.legal_first_name} ${item.legal_last_name}`,
        }));
    }
    return (projects.data ?? []).map((item) => ({
      id: item.id,
      label: `${item.name} (${item.code})`,
    }));
  };

  return (
    <OnboardingPage title="Mapping">
      <ul className="mapping-feature-list">
        {mappingFeatures.map((feature) => (
          <li key={feature.id}>
            <button
              type="button"
              className="mapping-feature-button"
              onClick={() => {
                setEditingProjectId(null);
                setEditingAssignmentId(null);
                setEditingAssocId(null);
                setActiveFeature(feature.id);
              }}
            >
              {feature.title}
            </button>
          </li>
        ))}
      </ul>

      <FeatureDialog
        open={activeFeature === "party-map"}
        title="Project party map"
        description="Choose a project, then add, edit, or search its party links."
        onClose={closeMappingFeature}
        extraWide
        panelClassName="govern-dialog mapping-dialog"
      >
      <div className="feature-onpage-list mapping-popout">
        <div className="mapping-popout-scroll">
        <section className="mapping-section">
          <h3>Project scope</h3>
          <div className="form-grid">
            <Field label="Project">
              <select
                value={partyProjectId}
                onChange={(event) => setPartyProjectId(event.target.value)}
                data-testid="party-project"
              >
                <option value="">Select project</option>
                {(projects.data ?? []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({item.code})
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </section>
        {partyProjectId && (
          <>
            <section className="mapping-section">
              <h3>Party links</h3>
            {partyLinks.isLoading && <p className="muted">Loading party links…</p>}
            {partyLinks.error && (
              <p className="error" role="alert">
                {partyLinks.error.message}
              </p>
            )}
            {!partyLinks.isLoading && !partyLinks.error && (
            <FeatureManageableRecords
              label=""
              emptyMessage="No party links on this project yet."
              addLabel="Add party link"
              searchPlaceholder="Search party links"
              onAdd={() => {
                setEditingPartyLinkId(null);
                setPartyForm({
                  pair_kind: "CLIENT_VENDOR",
                  a_id: "",
                  b_id: "",
                  is_primary: true,
                  notes: "",
                });
              }}
              onEdit={(id) => {
                const row = partyLinks.data?.find((item) => item.id === id);
                if (!row) return;
                const [aType, bType] = partyPairTypes(row.pair_kind);
                setEditingPartyLinkId(id);
                setPartyForm({
                  pair_kind: row.pair_kind,
                  a_id: row.left_type === aType ? row.left_id : row.right_id,
                  b_id: row.right_type === bType ? row.right_id : row.left_id,
                  is_primary: row.is_primary,
                  notes: row.notes ?? "",
                });
              }}
              onDelete={setPendingPartyLinkDeleteId}
              busyId={deletePartyMutation.isPending ? pendingPartyLinkDeleteId : null}
              records={(partyLinks.data ?? []).map((row) => ({
                id: row.id,
                title:
                  (
                    {
                      CLIENT_VENDOR: "Client ↔ Vendor",
                      CLIENT_IMPLEMENTATION: "Client ↔ Implementation",
                      VENDOR_IMPLEMENTATION: "Vendor ↔ Implementation",
                    } as Record<string, string>
                  )[row.pair_kind] ?? String(row.pair_kind).replaceAll("_", " "),
                meta: [
                  {
                    label: partyTypeLabel(row.left_type),
                    value:
                      row.left_type === "CLIENT"
                        ? clientName(row.left_id)
                        : row.left_type === "IMPLEMENTATION"
                          ? implementationName(row.left_id)
                          : vendorName(row.left_id),
                  },
                  {
                    label: partyTypeLabel(row.right_type),
                    value:
                      row.right_type === "CLIENT"
                        ? clientName(row.right_id)
                        : row.right_type === "IMPLEMENTATION"
                          ? implementationName(row.right_id)
                          : vendorName(row.right_id),
                  },
                  { label: "Primary", value: row.is_primary ? "Yes" : "No" },
                ],
              }))}
            />
            )}
            </section>
            <form
              id="mapping-party-form"
              className="mapping-section"
              onSubmit={(event) => {
                event.preventDefault();
                partyMutation.mutate();
              }}
            >
              <h3>{editingPartyLinkId ? "Edit party link" : "Party link details"}</h3>
              <div className="form-grid">
              <Field label="Pair kind">
                <select
                  value={partyForm.pair_kind}
                  onChange={(event) =>
                    setPartyForm((current) => ({
                      ...current,
                      pair_kind: event.target.value as PartyPairKind,
                      a_id: "",
                      b_id: "",
                    }))
                  }
                >
                  <option value="CLIENT_VENDOR">Client ↔ Vendor</option>
                  <option value="CLIENT_IMPLEMENTATION">Client ↔ Implementation</option>
                  <option value="VENDOR_IMPLEMENTATION">Vendor ↔ Implementation</option>
                </select>
              </Field>
              <Field label={partyTypeLabel(partyPairTypes(partyForm.pair_kind)[0])}>
                <select
                  value={partyForm.a_id}
                  onChange={(event) =>
                    setPartyForm((current) => ({ ...current, a_id: event.target.value }))
                  }
                  required
                >
                  <option value="">Select</option>
                  {edgeEntityOptions(partyPairTypes(partyForm.pair_kind)[0]).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={partyTypeLabel(partyPairTypes(partyForm.pair_kind)[1])}>
                <select
                  value={partyForm.b_id}
                  onChange={(event) =>
                    setPartyForm((current) => ({ ...current, b_id: event.target.value }))
                  }
                  required
                >
                  <option value="">Select</option>
                  {edgeEntityOptions(partyPairTypes(partyForm.pair_kind)[1]).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Primary for timesheet projection">
                <select
                  value={partyForm.is_primary ? "yes" : "no"}
                  onChange={(event) =>
                    setPartyForm((current) => ({
                      ...current,
                      is_primary: event.target.value === "yes",
                    }))
                  }
                >
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
              </Field>
              <div className="form-span">
              <Field label="Notes">
                <input
                  value={partyForm.notes}
                  onChange={(event) =>
                    setPartyForm((current) => ({ ...current, notes: event.target.value }))
                  }
                />
              </Field>
              {partyMutation.error && (
                <p className="error" role="alert">
                  {(partyMutation.error as Error).message}
                </p>
              )}
              {partyMutation.isSuccess && <SuccessMessage text="Party link saved." />}
              </div>
              </div>
            </form>
          </>
        )}
        </div>
        {partyProjectId && (
          <div className="mapping-dialog-footer">
            <button type="submit" form="mapping-party-form" disabled={partyMutation.isPending || !partyProjectId}>
              {partyMutation.isPending
                ? "Saving…"
                : editingPartyLinkId
                  ? "Save party link"
                  : "Add party link"}
            </button>
          </div>
        )}
      </div>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "chains" || activeFeature === "project"}
        title="Project parties (legacy)"
        description="Primary client, implementation, and vendor on each project."
        onClose={closeMappingFeature}
        extraWide
        panelClassName="govern-dialog mapping-dialog"
      >
      <div className="feature-onpage-list mapping-popout">
        <div className="mapping-popout-scroll">
        {projects.isLoading && <p className="muted">Loading projects…</p>}
        {projects.error && (
          <p className="error" role="alert">
            {projects.error.message}
          </p>
        )}
        {!projects.isLoading && (
          <section className="mapping-section">
            <h3>Projects</h3>
          <FeatureManageableRecords
            label=""
            emptyMessage="No projects yet. Add a project to build a chain."
            addLabel="Add project"
            searchPlaceholder="Search project chains"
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
          </section>
        )}
        </div>
      </div>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "links" || activeFeature === "assign"}
        title={`${PersonNoun} project links`}
        description={`Assign a ${personNoun} to a project and client.`}
        onClose={closeMappingFeature}
        extraWide
        panelClassName="govern-dialog mapping-dialog"
      >
      <div className="feature-onpage-list mapping-popout">
        <div className="mapping-popout-scroll">
        {assignments.isLoading && <p className="muted">Loading assignments…</p>}
        {assignments.error && (
          <p className="error" role="alert">
            {assignments.error.message}
          </p>
        )}
        {!assignments.isLoading && (
          <section className="mapping-section">
            <h3>Assignments</h3>
          <FeatureManageableRecords
            label=""
            emptyMessage={`No ${personNoun} assignments yet. Assign a ${personNoun} to create one.`}
            addLabel={`Assign ${personNoun}`}
            searchPlaceholder="Search assignments"
            onAdd={openCreateAssignment}
            onEdit={openEditAssignment}
            onDelete={(id) => {
              deleteAssignmentMutation.reset();
              setPendingAssignmentDeleteId(id);
            }}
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
          </section>
        )}
        </div>
      </div>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "track-impl"}
        title="Client → implementation"
        description="Review client and implementation maps."
        onClose={closeMappingFeature}
        extraWide
        panelClassName="govern-dialog mapping-dialog"
      >
      <div className="feature-onpage-list mapping-popout">
        <div className="mapping-popout-scroll">
        <section className="mapping-section">
          <h3>Client and implementation maps</h3>
        <FeatureManageableRecords
          label=""
          emptyMessage="No implementations yet."
          addLabel="Add implementation"
          searchPlaceholder="Search client–implementation maps"
          onAdd={() => {
            window.location.assign("/operations/implementations");
          }}
          onEdit={(id) => {
            window.location.assign(`/operations/implementations?edit=${encodeURIComponent(id)}`);
          }}
          records={(implementations.data ?? []).map((item) => ({
            id: item.id,
            title: item.name,
            meta: [
              { label: "Code", value: item.code },
              { label: "Client", value: clientName(item.client_id) },
              { label: "Status", value: item.status },
            ],
          }))}
        />
        </section>
        </div>
      </div>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "track-vendor"}
        title="Client → vendor"
        description="Review client and vendor maps."
        onClose={closeMappingFeature}
        extraWide
        panelClassName="govern-dialog mapping-dialog"
      >
      <div className="feature-onpage-list mapping-popout">
        <div className="mapping-popout-scroll">
        <section className="mapping-section">
          <h3>Client and vendor maps</h3>
        <FeatureManageableRecords
          label=""
          emptyMessage="No vendors yet. Add one with or without an implementation."
          addLabel="Add vendor"
          searchPlaceholder="Search client–vendor maps"
          onAdd={() => {
            window.location.assign("/operations/vendors");
          }}
          onEdit={(id) => {
            window.location.assign(`/operations/vendors?edit=${encodeURIComponent(id)}`);
          }}
          records={(vendors.data ?? []).map((item) => ({
            id: item.id,
            title: item.legal_name,
            meta: [
              { label: "Code", value: item.code },
              { label: "Client", value: clientName(item.client_id) },
              {
                label: "Implementation",
                value: item.implementation_id
                  ? implementationName(item.implementation_id)
                  : "Direct (none)",
              },
            ],
          }))}
        />
        </section>
        </div>
      </div>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "track-worker"}
        title={`Client → ${personNoun}`}
        description={`Map a ${personNoun} to a client.`}
        onClose={closeMappingFeature}
        extraWide
        panelClassName="govern-dialog mapping-dialog"
      >
      <div className="feature-onpage-list mapping-popout">
        <div className="mapping-popout-scroll">
        {associations.isLoading && <p className="muted">Loading consultant associations…</p>}
        {associations.error && (
          <p className="error" role="alert">
            {associations.error.message}
          </p>
        )}
        {!associations.isLoading && !associations.error && (
          <section className="mapping-section">
            <h3>Associations</h3>
          <FeatureManageableRecords
            label=""
            emptyMessage={`No client–${personNoun} associations yet.`}
            addLabel={`Map ${personNoun}`}
            searchPlaceholder={`Search ${personNoun} associations`}
            onAdd={() => {
              setEditingAssocId(null);
              setAssocForm({
                client_id: "",
                worker_id: "",
                association_kind: "WORK",
                status: "ACTIVE",
                start_date: "",
                end_date: "",
                leave_reason: "",
                notes: "",
              });
            }}
            onEdit={(id) => {
              const row = associations.data?.find((item) => item.id === id);
              if (!row) return;
              setEditingAssocId(id);
              setAssocForm({
                client_id: row.client_id,
                worker_id: row.worker_id,
                association_kind: row.association_kind,
                status: row.status,
                start_date: dateInput(row.start_date),
                end_date: dateInput(row.end_date),
                leave_reason: row.leave_reason ?? "",
                notes: row.notes ?? "",
              });
            }}
            onDelete={setPendingAssocDeleteId}
            busyId={deleteAssocMutation.isPending ? pendingAssocDeleteId : null}
            records={associations.data?.map((row) => ({
              id: row.id,
              title: workerName(row.worker_id),
              meta: [
                { label: "Client", value: clientName(row.client_id) },
                { label: "Kind", value: row.association_kind },
                { label: "Status", value: row.status },
                { label: "End", value: row.end_date ?? "—" },
              ],
            }))}
          />
          </section>
        )}
        <form
          id="mapping-assoc-form"
          className="mapping-section"
          onSubmit={(event) => {
            event.preventDefault();
            assocMutation.mutate();
          }}
        >
          <h3>{editingAssocId ? "Edit association" : `Map a ${personNoun}`}</h3>
          <div className="form-grid">
          <Field label="Client">
            <select
              value={assocForm.client_id}
              onChange={(event) =>
                setAssocForm((current) => ({ ...current, client_id: event.target.value }))
              }
              required
            >
              <option value="">Select client</option>
              {(clients.data ?? []).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.display_name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={PersonNoun}>
            <select
              value={assocForm.worker_id}
              onChange={(event) =>
                setAssocForm((current) => ({ ...current, worker_id: event.target.value }))
              }
              required
            >
              <option value="">Select {personNoun}</option>
              {(workers.data ?? [])
                .filter((item) => companyWorkerVisible(item, staff.data))
                .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.legal_first_name} {item.legal_last_name} ({item.employee_number})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Association kind">
            <select
              value={assocForm.association_kind}
              onChange={(event) =>
                setAssocForm((current) => ({
                  ...current,
                  association_kind: event.target.value as "WORK" | "LEAVE",
                }))
              }
            >
              <option value="WORK">Work</option>
              <option value="LEAVE">Leave</option>
            </select>
          </Field>
          <Field label="Status">
            <select
              value={assocForm.status}
              onChange={(event) =>
                setAssocForm((current) => ({
                  ...current,
                  status: event.target.value as "ACTIVE" | "LEFT" | "ON_LEAVE",
                }))
              }
            >
              <option value="ACTIVE">Active</option>
              <option value="ON_LEAVE">On leave</option>
              <option value="LEFT">Left</option>
            </select>
          </Field>
          <Field label="Start date">
            <input
              type="date"
              value={assocForm.start_date}
              onChange={(event) =>
                setAssocForm((current) => ({ ...current, start_date: event.target.value }))
              }
              required
            />
          </Field>
          <Field label="End date">
            <input
              type="date"
              value={assocForm.end_date}
              onChange={(event) =>
                setAssocForm((current) => ({ ...current, end_date: event.target.value }))
              }
            />
          </Field>
          <Field label="Leave reason">
            <input
              value={assocForm.leave_reason}
              onChange={(event) =>
                setAssocForm((current) => ({ ...current, leave_reason: event.target.value }))
              }
            />
          </Field>
          <div className="form-span">
          <Field label="Notes">
            <input
              value={assocForm.notes}
              onChange={(event) =>
                setAssocForm((current) => ({ ...current, notes: event.target.value }))
              }
            />
          </Field>
          </div>
          {assocMutation.error && (
            <p className="error form-span" role="alert">
              {(assocMutation.error as Error).message}
            </p>
          )}
          {assocMutation.isSuccess && (
            <div className="form-span">
              <SuccessMessage text={editingAssocId ? "Association updated." : "Association saved."} />
            </div>
          )}
          </div>
        </form>
        </div>
        <div className="mapping-dialog-footer">
          <button type="submit" form="mapping-assoc-form" disabled={assocMutation.isPending}>
            {assocMutation.isPending
              ? "Saving…"
              : editingAssocId
                ? "Save association"
                : `Save client→${personNoun} map`}
          </button>
        </div>
      </div>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "project-edges"}
        title="Advanced entity edges"
        description="Add, edit, or search directed entity links."
        onClose={closeMappingFeature}
        extraWide
        panelClassName="govern-dialog mapping-dialog"
      >
      <div className="feature-onpage-list mapping-popout">
        <div className="mapping-popout-scroll">
        <section className="mapping-section">
          <h3>Entity links</h3>
        <FeatureManageableRecords
          label=""
          emptyMessage="No project entity links yet."
          addLabel="Add entity link"
          searchPlaceholder="Search entity links"
          onAdd={() => {
            setEditingEdgeId(null);
            setEdgeForm({
              source_type: "CLIENT",
              source_id: "",
              target_type: "VENDOR",
              target_id: "",
              mapping_track: "PROJECT_LINK",
              project_id: "",
              notes: "",
            });
          }}
          onEdit={(id) => {
            const row = entityMappings.data?.find((item) => item.id === id);
            if (!row) return;
            setEditingEdgeId(id);
            setEdgeForm({
              source_type: row.source_type,
              source_id: row.source_id,
              target_type: row.target_type,
              target_id: row.target_id,
              mapping_track: row.mapping_track,
              project_id: row.project_id ?? "",
              notes: row.notes ?? "",
            });
          }}
          onDelete={setPendingEdgeDeleteId}
          busyId={deleteEdgeMutation.isPending ? pendingEdgeDeleteId : null}
          records={(entityMappings.data ?? []).map((row) => ({
            id: row.id,
            title: `${partyTypeLabel(row.source_type)} → ${partyTypeLabel(row.target_type)}`,
            meta: [
              {
                label: "Track",
                value:
                  (
                    {
                      PROJECT_LINK: "Project link",
                      CLIENT_IMPLEMENTATION: "Client → implementation",
                      CLIENT_VENDOR: "Client → vendor",
                      CLIENT_WORKER: "Client → consultant",
                    } as Record<string, string>
                  )[row.mapping_track] ?? row.mapping_track,
              },
              {
                label: "Project",
                value: row.project_id ? projectName(row.project_id) : "—",
              },
              { label: "Source", value: edgeEntityLabel(row.source_type, row.source_id) },
              { label: "Target", value: edgeEntityLabel(row.target_type, row.target_id) },
            ],
          }))}
        />
        </section>
        <form
          id="mapping-edge-form"
          className="mapping-section"
          onSubmit={(event) => {
            event.preventDefault();
            edgeMutation.mutate();
          }}
        >
          <h3>{editingEdgeId ? "Edit entity link" : "Entity link details"}</h3>
          <div className="form-grid">
          <Field label="Project (optional scope)">
            <select
              value={edgeForm.project_id}
              onChange={(event) =>
                setEdgeForm((current) => ({ ...current, project_id: event.target.value }))
              }
            >
              <option value="">No project scope</option>
              {(projects.data ?? []).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({item.code})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Mapping track">
            <select
              value={edgeForm.mapping_track}
              onChange={(event) =>
                setEdgeForm((current) => ({
                  ...current,
                  mapping_track: event.target.value as typeof edgeForm.mapping_track,
                }))
              }
            >
              <option value="PROJECT_LINK">Project link</option>
              <option value="CLIENT_IMPLEMENTATION">Client → implementation</option>
              <option value="CLIENT_VENDOR">Client → vendor</option>
              <option value="CLIENT_WORKER">Client → consultant</option>
            </select>
          </Field>
          <Field label="Source type">
            <select
              value={edgeForm.source_type}
              onChange={(event) =>
                setEdgeForm((current) => ({
                  ...current,
                  source_type: event.target.value as EntityMappingType,
                  source_id: "",
                }))
              }
            >
              {(["CLIENT", "IMPLEMENTATION", "VENDOR", "WORKER", "PROJECT"] as const).map(
                (type) => (
                  <option key={type} value={type}>
                    {partyTypeLabel(type)}
                  </option>
                ),
              )}
            </select>
          </Field>
          <Field label="Source">
            <select
              value={edgeForm.source_id}
              onChange={(event) =>
                setEdgeForm((current) => ({ ...current, source_id: event.target.value }))
              }
              required
            >
              <option value="">Select source</option>
              {edgeEntityOptions(edgeForm.source_type).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Target type">
            <select
              value={edgeForm.target_type}
              onChange={(event) =>
                setEdgeForm((current) => ({
                  ...current,
                  target_type: event.target.value as EntityMappingType,
                  target_id: "",
                }))
              }
            >
              {(["CLIENT", "IMPLEMENTATION", "VENDOR", "WORKER", "PROJECT"] as const).map(
                (type) => (
                  <option key={type} value={type}>
                    {partyTypeLabel(type)}
                  </option>
                ),
              )}
            </select>
          </Field>
          <Field label="Target">
            <select
              value={edgeForm.target_id}
              onChange={(event) =>
                setEdgeForm((current) => ({ ...current, target_id: event.target.value }))
              }
              required
            >
              <option value="">Select target</option>
              {edgeEntityOptions(edgeForm.target_type).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </Field>
          <div className="form-span">
          <Field label="Notes">
            <input
              value={edgeForm.notes}
              onChange={(event) =>
                setEdgeForm((current) => ({ ...current, notes: event.target.value }))
              }
            />
          </Field>
          </div>
          {edgeMutation.error && (
            <p className="error form-span" role="alert">
              {(edgeMutation.error as Error).message}
            </p>
          )}
          {edgeMutation.isSuccess && (
            <div className="form-span">
              <SuccessMessage text="Entity mapping edge saved." />
            </div>
          )}
          </div>
        </form>
        </div>
        <div className="mapping-dialog-footer">
          <button type="submit" form="mapping-edge-form" disabled={edgeMutation.isPending}>
            {edgeMutation.isPending
              ? "Saving…"
              : editingEdgeId
                ? "Save directed edge"
                : "Save directed edge"}
          </button>
        </div>
      </div>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "project"}
        title={editingProjectId ? "Edit project" : "Add project"}
        description="Set the project identity and optional primary parties."
        onClose={() => {
          setActiveFeature("chains");
          setEditingProjectId(null);
        }}
        extraWide
        panelClassName="govern-dialog mapping-dialog"
      >
      <form
        id="mapping-project-form"
        className="mapping-popout"
        onSubmit={projectForm.handleSubmit((value) => projectMutation.mutate(value))}
      >
        <div className="mapping-popout-scroll">
        <section className="mapping-section">
          <h3>Project details</h3>
          <p className="muted">
            Parties are optional here — prefer Project party map after create. Selecting a
            primary trio still seeds party links for timesheets.
          </p>
          <div className="form-grid">
          <Field label="Client (optional)">
            <select {...projectForm.register("client_id")}>
              <option value="">None — map later</option>
              {clients.data?.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.display_name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Implementation (optional)">
            <select {...projectForm.register("implementation_id")}>
              <option value="">None — map later</option>
              {implementations.data?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Vendor (optional)">
            <select {...projectForm.register("vendor_id")}>
              <option value="">None — map later</option>
              {vendors.data?.map((vendor) => (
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
          <div className="form-span">
            <Field label="Description">
              <textarea {...projectForm.register("description")} rows={3} />
            </Field>
          </div>
          <div className="form-span">
            <Field label="Technology stack (optional, comma-separated)">
              <input {...projectForm.register("technology_stack_text")} />
            </Field>
          </div>
          <Field label="Start date">
            <input {...projectForm.register("start_date")} type="date" />
          </Field>
          <Field
            label="End date (optional)"
            error={projectForm.formState.errors.end_date?.message}
          >
            <input {...projectForm.register("end_date")} type="date" />
          </Field>
          <Field label="Job type">
            <select {...projectForm.register("location_type")}>
              <option value="REMOTE">Remote</option>
              <option value="HYBRID">Hybrid</option>
              <option value="ONSITE">Onsite</option>
            </select>
          </Field>
          <Field
            label="City"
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
          <Controller
            name="manager_phone"
            control={projectForm.control}
            render={({ field }) => (
              <BoundPhoneField
                label="Project manager phone"
                error={projectForm.formState.errors.manager_phone?.message}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
              />
            )}
          />
          </div>
        </section>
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
        </div>
        <div className="mapping-dialog-footer">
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
        title={
          editingAssignmentId
            ? `Edit ${personNoun} assignment`
            : `Assign ${personNoun} to project`
        }
        description={`Choose a ${personNoun}, project, and role.`}
        onClose={() => {
          setActiveFeature("links");
          setEditingAssignmentId(null);
        }}
        extraWide
        panelClassName="govern-dialog mapping-dialog"
      >
      <form
        className="mapping-popout"
        onSubmit={assignment.handleSubmit((value) => assignmentMutation.mutate(value))}
      >
        <div className="mapping-popout-scroll">
        <section className="mapping-section">
          <h3>Assignment details</h3>
        <div className="form-grid">
          <Field label={PersonNoun}>
            <select {...assignment.register("worker_id")}>
              <option value="">Select {personNoun}</option>
              {workers.data
                ?.filter((worker) => companyWorkerVisible(worker, staff.data))
                .map((worker) => (
                <option key={worker.id} value={worker.id}>
                  {worker.legal_first_name} {worker.legal_last_name} ({worker.employee_number})
                </option>
              ))}
            </select>
          </Field>
          {selectedWorkerId && (
            <div className="form-span identity-summary" role="status">
              {privateDetails.isLoading && <p className="muted">Loading identity expiry…</p>}
              {!canReadPrivate && (
                <p className="muted">
                  Passport and visa dates are hidden for your role. Enter the end date by hand.
                </p>
              )}
              {privateData && (
                <p>
                  Passport expiry:{" "}
                  <strong>{privateData.passport_expiry_date ?? "Not set"}</strong>
                  {" — "}
                  Visa expiry: <strong>{privateData.visa_expiry_date ?? "Not set"}</strong>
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
          <Field
            label={
              canReadPrivate ? "End date (from visa expiry when available)" : "End date"
            }
          >
            <input {...assignment.register("end_date")} type="date" />
          </Field>
        </div>
        </section>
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
                : `${PersonNoun} mapped to project and client.`
            }
          />
        )}
        </div>
        <div className="mapping-dialog-footer">
          <button type="submit" disabled={assignmentMutation.isPending}>
            {assignmentMutation.isPending
              ? "Saving…"
              : editingAssignmentId
                ? "Save assignment"
                : `Assign ${personNoun}`}
          </button>
        </div>
      </form>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "docs"}
        title="Contract documents"
        description="Upload a contract document against a project."
        onClose={closeMappingFeature}
        extraWide
        panelClassName="govern-dialog mapping-dialog"
      >
        <ProjectDocumentUpload projects={projects.data ?? []} />
      </FeatureDialog>

      <FeatureConfirmDialog
        open={Boolean(pendingProjectDeleteId)}
        title="Delete project"
        description={
          pendingProjectDelete
            ? [
                `Delete ${pendingProjectDelete.name} (${pendingProjectDelete.code})?`,
                projectDeleteImpact.data?.warning,
                projectDeleteImpact.data?.dependents?.length
                  ? `Also removes: ${projectDeleteImpact.data.dependents
                      .map(
                        (item) =>
                          `${item.count} ${item.label}${item.count === 1 ? "" : "s"}`,
                      )
                      .join(", ")}.`
                  : null,
              ]
                .filter(Boolean)
                .join(" ")
            : "Delete this project? Everything related will also be deleted."
        }
        confirmLabel="Delete all"
        busy={deleteProjectMutation.isPending || projectDeleteImpact.isLoading}
        error={
          deleteProjectMutation.error?.message ||
          (projectDeleteImpact.error as Error | null)?.message
        }
        onConfirm={() => {
          if (!pendingProjectDeleteId || projectDeleteImpact.isLoading) return;
          deleteProjectMutation.mutate(pendingProjectDeleteId);
        }}
        onClose={() => {
          if (deleteProjectMutation.isPending) return;
          setPendingProjectDeleteId(null);
          deleteProjectMutation.reset();
        }}
      />
      <FeatureConfirmDialog
        open={Boolean(pendingAssignmentDeleteId)}
        title="Delete assignment"
        description={
          pendingAssignmentDelete
            ? [
                `Delete assignment for ${workerName(pendingAssignmentDelete.worker_id)} on ${projectName(pendingAssignmentDelete.project_id)}?`,
                assignmentDeleteImpact.data?.warning,
                assignmentDeleteImpact.data?.dependents?.length
                  ? `Also removes: ${assignmentDeleteImpact.data.dependents
                      .map(
                        (item) =>
                          `${item.count} ${item.label}${item.count === 1 ? "" : "s"}`,
                      )
                      .join(", ")}.`
                  : null,
              ]
                .filter(Boolean)
                .join(" ")
            : `Delete this ${personNoun} assignment? Related timesheet setups and sheets will also be deleted.`
        }
        confirmLabel="Delete all"
        busy={deleteAssignmentMutation.isPending || assignmentDeleteImpact.isLoading}
        error={
          deleteAssignmentMutation.error?.message ||
          (assignmentDeleteImpact.error as Error | null)?.message
        }
        onConfirm={() => {
          if (!pendingAssignmentDeleteId || assignmentDeleteImpact.isLoading) return;
          deleteAssignmentMutation.mutate(pendingAssignmentDeleteId);
        }}
        onClose={() => {
          if (deleteAssignmentMutation.isPending) return;
          setPendingAssignmentDeleteId(null);
          deleteAssignmentMutation.reset();
        }}
      />
      <FeatureConfirmDialog
        open={Boolean(pendingAssocDeleteId)}
        title={`Delete ${personNoun} association`}
        description={`Remove this client→${personNoun} association?`}
        busy={deleteAssocMutation.isPending}
        error={deleteAssocMutation.error?.message}
        onConfirm={() => {
          if (pendingAssocDeleteId) deleteAssocMutation.mutate(pendingAssocDeleteId);
        }}
        onClose={() => {
          if (!deleteAssocMutation.isPending) {
            setPendingAssocDeleteId(null);
            deleteAssocMutation.reset();
          }
        }}
      />
      <FeatureConfirmDialog
        open={Boolean(pendingEdgeDeleteId)}
        title="Delete entity mapping"
        description="Remove this directed mapping edge?"
        busy={deleteEdgeMutation.isPending}
        error={deleteEdgeMutation.error?.message}
        onConfirm={() => {
          if (pendingEdgeDeleteId) deleteEdgeMutation.mutate(pendingEdgeDeleteId);
        }}
        onClose={() => {
          if (!deleteEdgeMutation.isPending) {
            setPendingEdgeDeleteId(null);
            deleteEdgeMutation.reset();
          }
        }}
      />
      <FeatureConfirmDialog
        open={Boolean(pendingPartyLinkDeleteId)}
        title="Delete party link"
        description="Remove this project party link? Primary projection on the project will resync."
        busy={deletePartyMutation.isPending}
        error={deletePartyMutation.error?.message}
        onConfirm={() => {
          if (pendingPartyLinkDeleteId) deletePartyMutation.mutate(pendingPartyLinkDeleteId);
        }}
        onClose={() => {
          if (!deletePartyMutation.isPending) {
            setPendingPartyLinkDeleteId(null);
            deletePartyMutation.reset();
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
  const queryClient = useQueryClient();
  const [ownerId, setOwnerId] = useState("");
  const [documentType, setDocumentType] = useState("MSA");
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const stored = useQuery({
    queryKey: ["stored-documents", "project", ownerId],
    queryFn: () => listProjectDocuments(ownerId),
    enabled: Boolean(ownerId),
  });

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ownerId || !file) {
      setError("Select a project and file.");
      return;
    }
    const sizeError = uploadSizeError(file);
    if (sizeError) {
      setError(sizeError);
      return;
    }
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      await uploadProjectDocument(ownerId, documentType, file);
      setMessage("Document uploaded.");
      setFile(null);
      await queryClient.invalidateQueries({ queryKey: ["stored-documents", "project", ownerId] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setPending(false);
    }
  };

  return (
    <form className="mapping-popout" onSubmit={onSubmit}>
      <div className="mapping-popout-scroll">
        <section className="mapping-section">
          <h3>Document details</h3>
          <div className="form-grid">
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
                <option value="MSA">MSA — Master Service Agreement</option>
                <option value="PO">PO — Purchase Order</option>
                <option value="OTHER_CONTRACT">Other contract</option>
              </select>
            </Field>
            <div className="form-span">
              <Field label="File">
                <input type="file" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
              </Field>
            </div>
          </div>
          {ownerId ? (
            <StoredDocumentList
              documents={stored.data?.documents ?? []}
              emptyMessage={stored.isLoading ? "Loading files…" : "No files uploaded yet."}
            />
          ) : null}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {message && <SuccessMessage text={message} />}
        </section>
      </div>
      <div className="mapping-dialog-footer">
        <button type="submit" disabled={pending}>
          {pending ? "Uploading…" : "Upload document"}
        </button>
      </div>
    </form>
  );
}
