import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Navigate, NavLink, Route, Routes } from "react-router";
import { z } from "zod";

import {
  assignWorker,
  confirmDocumentExpiry,
  createProject,
  createWorker,
  getWorkerPrivate,
  listClients,
  listImplementations,
  listProjects,
  listVendors,
  listWorkers,
  uploadProjectDocument,
  uploadWorkerDocument,
  type DocumentUploadResult,
} from "./api";

const phone = z.string().regex(/^\+[1-9]\d{7,14}$/, "Use E.164 format").or(z.literal(""));
const workerSchema = z.object({
  employee_number: z.string().min(2),
  legal_first_name: z.string().min(1),
  legal_last_name: z.string().min(1),
  preferred_name: z.string(),
  work_email: z.email(),
  phone,
  technology_skills_text: z.string().min(1),
  university: z.string(),
  status: z.enum(["DRAFT", "ACTIVE", "INACTIVE"]),
  address_line1: z.string().min(3),
  address_line2: z.string(),
  city: z.string().min(2),
  region: z.string(),
  postal_code: z.string().min(2),
  country: z.string().regex(/^[A-Za-z]{2}$/),
  passport_number: z.string().min(4),
  passport_expiry_date: z.string(),
  visa_status: z.string().min(2),
  visa_expiry_date: z.string(),
});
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

type WorkerForm = z.infer<typeof workerSchema>;
type ProjectForm = z.infer<typeof projectSchema>;
type AssignmentForm = z.infer<typeof assignmentSchema>;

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

function FormSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="card form-section">
      <div className="form-section-heading">
        <h2>{title}</h2>
        {description && <p className="muted">{description}</p>}
      </div>
      <div className="form-grid">{children}</div>
    </section>
  );
}

function DocumentUpload({
  owners,
  ownerLabel,
  documentTypes,
  onUpload,
  supportsExpiryReview = false,
  onExpiryConfirmed,
}: {
  owners: { id: string; label: string }[];
  ownerLabel: string;
  documentTypes: string[];
  onUpload: (ownerId: string, documentType: string, file: File) => Promise<DocumentUploadResult>;
  supportsExpiryReview?: boolean;
  onExpiryConfirmed?: (ownerId: string, documentType: string, expiryDate: string) => void;
}) {
  const [ownerId, setOwnerId] = useState("");
  const [documentType, setDocumentType] = useState(documentTypes[0]);
  const [file, setFile] = useState<File | null>(null);
  const [expiryDate, setExpiryDate] = useState("");
  const [reviewReason, setReviewReason] = useState("Verified against source document");
  const mutation = useMutation({
    mutationFn: () => {
      if (!file || !ownerId) throw new Error("Select an employee and file");
      return onUpload(ownerId, documentType, file);
    },
    onSuccess: (result) => {
      const proposed = result.extraction?.proposed_expiry_date;
      if (proposed) {
        setExpiryDate(proposed.slice(0, 10));
      }
    },
  });
  const confirmation = useMutation({
    mutationFn: () => {
      if (!mutation.data || !expiryDate || reviewReason.trim().length < 3) {
        throw new Error("Enter the verified expiry date and a short review note");
      }
      return confirmDocumentExpiry(mutation.data.document.id, expiryDate, reviewReason);
    },
    onSuccess: () => {
      if (ownerId && expiryDate) {
        onExpiryConfirmed?.(ownerId, documentType, expiryDate);
      }
    },
  });
  return (
    <section className="card form-section upload-card">
      <div className="form-section-heading">
        <h2>Identity document upload</h2>
        <p className="muted">
          Upload passport and visa images (JPEG/PNG) or PDF up to 20 MB. Extraction proposes an
          expiry date; confirm before it is written to the employee record.
        </p>
      </div>
      <div className="form-grid">
        <Field label={ownerLabel}>
          <select value={ownerId} onChange={(event) => setOwnerId(event.target.value)}>
            <option value="">Select</option>
            {owners.map((owner) => (
              <option key={owner.id} value={owner.id}>
                {owner.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Document type">
          <select value={documentType} onChange={(event) => setDocumentType(event.target.value)}>
            {documentTypes.map((type) => (
              <option key={type} value={type}>
                {type === "PASSPORT" ? "Passport" : type === "VISA" ? "Visa" : type}
              </option>
            ))}
          </select>
        </Field>
        <Field label={documentType === "PASSPORT" ? "Passport image" : documentType === "VISA" ? "Visa image" : "File"}>
          <input
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,image/*"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </Field>
        <button type="button" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
          {mutation.isPending ? "Extracting…" : "Upload and extract expiry"}
        </button>
      </div>
      {mutation.error && (
        <p className="error" role="alert">
          {mutation.error.message}
        </p>
      )}
      {mutation.data && (
        <div className="manual-review" role="status">
          <p className="success-note">
            Upload validated ({mutation.data.document.detected_mime}).
            {mutation.data.extraction?.provider
              ? ` Extraction provider: ${mutation.data.extraction.provider}.`
              : ""}
          </p>
          {supportsExpiryReview && mutation.data.extraction && (
            <>
              <p>
                Suggested expiry:{" "}
                <strong>{mutation.data.extraction.proposed_expiry_date ?? "Not detected — enter manually"}</strong>
                {" · "}
                Confidence: <strong>{mutation.data.extraction.confidence}</strong>
              </p>
              <div className="form-grid compact">
                <Field label="Confirm expiry date">
                  <input
                    type="date"
                    value={expiryDate}
                    onChange={(event) => setExpiryDate(event.target.value)}
                  />
                </Field>
                <Field label="Review note">
                  <input value={reviewReason} onChange={(event) => setReviewReason(event.target.value)} />
                </Field>
                <button
                  type="button"
                  disabled={confirmation.isPending}
                  onClick={() => confirmation.mutate()}
                >
                  Confirm and apply to employee
                </button>
              </div>
              {confirmation.isSuccess && (
                <p className="success-note">Expiry confirmed and applied to the employee record.</p>
              )}
              {confirmation.error && <p className="error">{confirmation.error.message}</p>}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function EmployeeOnboarding() {
  const queryClient = useQueryClient();
  const workers = useQuery({ queryKey: ["acme-demo", "workers"], queryFn: listWorkers });
  const projects = useQuery({ queryKey: ["acme-demo", "projects"], queryFn: listProjects });
  const form = useForm<WorkerForm>({
    resolver: zodResolver(workerSchema),
    defaultValues: {
      status: "DRAFT",
      preferred_name: "",
      phone: "",
      university: "",
      address_line2: "",
      region: "",
      country: "GB",
      passport_expiry_date: "",
      visa_expiry_date: "",
    },
  });
  const createMutation = useMutation({
    mutationFn: (value: WorkerForm) =>
      createWorker({
        ...value,
        technology_skills: value.technology_skills_text
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
        technology_skills_text: undefined,
        passport_expiry_date: value.passport_expiry_date || null,
        visa_expiry_date: value.visa_expiry_date || null,
      }),
    onSuccess: () => {
      form.reset();
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "workers"] });
    },
  });
  const assignment = useForm<AssignmentForm>({
    resolver: zodResolver(assignmentSchema),
    defaultValues: { worker_id: "", project_id: "", role_title: "", start_date: "", end_date: "" },
  });
  const selectedWorkerId = useWatch({ control: assignment.control, name: "worker_id" });
  const privateDetails = useQuery({
    queryKey: ["worker-private", selectedWorkerId],
    queryFn: () => getWorkerPrivate(selectedWorkerId),
    enabled: Boolean(selectedWorkerId),
  });
  useEffect(() => {
    if (!privateDetails.data) return;
    if (privateDetails.data.visa_expiry_date) {
      assignment.setValue("end_date", privateDetails.data.visa_expiry_date.slice(0, 10));
    }
  }, [privateDetails.data, assignment]);
  const assignmentMutation = useMutation({
    mutationFn: (value: AssignmentForm) =>
      assignWorker({ ...value, end_date: value.end_date || null }),
    onSuccess: () => assignment.reset(),
  });
  return (
    <section className="onboarding-flow page-stack">
      <div className="page-heading">
        <p className="eyebrow">Workforce</p>
        <h1>Employee onboarding</h1>
        <p>
          Complete each section in order: profile, private identity, passport/visa upload, then
          project allocation. Expiry dates extracted from documents can populate the allocation end
          date.
        </p>
      </div>

      <form
        className="onboarding-stack"
        onSubmit={form.handleSubmit((value) => createMutation.mutate(value))}
      >
        <FormSection
          title="1. Employee profile"
          description="Corporate identity used across workforce and timesheet setups."
        >
          <Field label="Employee number">
            <input {...form.register("employee_number")} />
          </Field>
          <Field label="Status">
            <select {...form.register("status")}>
              <option value="DRAFT">Draft</option>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </Field>
          <Field label="Legal first name">
            <input {...form.register("legal_first_name")} />
          </Field>
          <Field label="Legal last name">
            <input {...form.register("legal_last_name")} />
          </Field>
          <Field label="Preferred name">
            <input {...form.register("preferred_name")} />
          </Field>
          <Field label="Work email">
            <input {...form.register("work_email")} type="email" />
          </Field>
          <Field label="Phone (E.164)" error={form.formState.errors.phone?.message}>
            <input {...form.register("phone")} placeholder="+442071234567" />
          </Field>
          <Field label="Technology skills (comma-separated)">
            <input {...form.register("technology_skills_text")} />
          </Field>
          <Field label="University">
            <input {...form.register("university")} />
          </Field>
        </FormSection>

        <FormSection
          title="2. Address and travel documents"
          description="Private details stay tenant-scoped. You can refine passport and visa expiry after upload."
        >
          <Field label="Address line 1">
            <input {...form.register("address_line1")} />
          </Field>
          <Field label="Address line 2">
            <input {...form.register("address_line2")} />
          </Field>
          <Field label="City">
            <input {...form.register("city")} />
          </Field>
          <Field label="State / region">
            <input {...form.register("region")} />
          </Field>
          <Field label="Postal code">
            <input {...form.register("postal_code")} />
          </Field>
          <Field label="Country (ISO-2)">
            <input {...form.register("country")} maxLength={2} />
          </Field>
          <Field label="Passport number">
            <input {...form.register("passport_number")} autoComplete="off" />
          </Field>
          <Field label="Passport expiry">
            <input {...form.register("passport_expiry_date")} type="date" />
          </Field>
          <Field label="Visa status">
            <input {...form.register("visa_status")} />
          </Field>
          <Field label="Visa expiry">
            <input {...form.register("visa_expiry_date")} type="date" />
          </Field>
        </FormSection>

        <div className="card form-actions">
          {createMutation.error && (
            <p className="error" role="alert">
              {createMutation.error.message}
            </p>
          )}
          {createMutation.isSuccess && (
            <p className="success-note" role="status">
              Employee created. Continue with document upload and allocation below.
            </p>
          )}
          <button type="submit" disabled={createMutation.isPending}>
            {createMutation.isPending ? "Saving employee…" : "Save employee profile"}
          </button>
        </div>
      </form>

      <DocumentUpload
        owners={
          workers.data?.map((worker) => ({
            id: worker.id,
            label: `${worker.employee_number} · ${worker.legal_first_name} ${worker.legal_last_name}`,
          })) ?? []
        }
        ownerLabel="Employee"
        documentTypes={["PASSPORT", "VISA"]}
        onUpload={uploadWorkerDocument}
        supportsExpiryReview
        onExpiryConfirmed={(ownerId, documentType, expiryDate) => {
          if (documentType === "VISA") {
            form.setValue("visa_expiry_date", expiryDate);
          } else if (documentType === "PASSPORT") {
            form.setValue("passport_expiry_date", expiryDate);
          }
          queryClient.invalidateQueries({ queryKey: ["worker-private", ownerId] });
        }}
      />

      <form
        className="card form-section assignment-card"
        onSubmit={assignment.handleSubmit((value) => assignmentMutation.mutate(value))}
      >
        <div className="form-section-heading">
          <h2>3. Project allocation</h2>
          <p className="muted">
            Link the employee to a project. Visa expiry from the identity record is suggested as the
            allocation end date when available.
          </p>
        </div>
        <div className="form-grid">
          <Field label="Employee">
            <select {...assignment.register("worker_id")}>
              <option value="">Select employee</option>
              {workers.data?.map((worker) => (
                <option key={worker.id} value={worker.id}>
                  {worker.employee_number} · {worker.legal_first_name} {worker.legal_last_name}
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
                  {" · "}
                  Visa expiry: <strong>{privateDetails.data.visa_expiry_date ?? "Not set"}</strong>
                </p>
              )}
              {privateDetails.error && (
                <p className="error">{(privateDetails.error as Error).message}</p>
              )}
            </div>
          )}
          <Field label="Project">
            <select {...assignment.register("project_id")}>
              <option value="">Select project</option>
              {projects.data?.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.code} · {project.name}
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
            <p className="success-note" role="status">
              Employee allocated to the project.
            </p>
          )}
          <button type="submit" disabled={assignmentMutation.isPending}>
            {assignmentMutation.isPending ? "Assigning…" : "Assign employee"}
          </button>
        </div>
      </form>
    </section>
  );
}

function ProjectOnboarding() {
  const queryClient = useQueryClient();
  const clients = useQuery({ queryKey: ["acme-demo", "clients"], queryFn: listClients });
  const form = useForm<ProjectForm>({
    resolver: zodResolver(projectSchema),
    defaultValues: {
      client_id: "",
      implementation_id: "",
      vendor_id: "",
      status: "PLANNED",
      end_date: "",
      location_type: "REMOTE",
      location_city: "",
      location_country: "GB",
      manager_phone: "",
    },
  });
  const selectedClient = useWatch({ control: form.control, name: "client_id" });
  const selectedImplementation = useWatch({ control: form.control, name: "implementation_id" });
  const implementations = useQuery({
    queryKey: ["acme-demo", "implementations", selectedClient],
    queryFn: () => listImplementations(selectedClient),
    enabled: Boolean(selectedClient),
  });
  const vendors = useQuery({ queryKey: ["acme-demo", "vendors"], queryFn: listVendors });
  const projects = useQuery({ queryKey: ["acme-demo", "projects"], queryFn: listProjects });
  const eligibleVendors = vendors.data?.filter(
    (vendor) => vendor.client_id === selectedClient && vendor.implementation_id === selectedImplementation,
  );
  const mutation = useMutation({
    mutationFn: (value: ProjectForm) =>
      createProject({
        ...value,
        technology_stack: value.technology_stack_text.split(",").map((item) => item.trim()).filter(Boolean),
        technology_stack_text: undefined,
        end_date: value.end_date || null,
      }),
    onSuccess: () => {
      form.reset();
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "projects"] });
    },
  });
  return (
    <section className="onboarding-flow page-stack">
      <div className="page-heading">
        <p className="eyebrow">Workforce</p>
        <h1>Project onboarding</h1>
        <p>
          Map client, implementation, and vendor relationships, then capture delivery details and
          contract documents.
        </p>
      </div>
      <form
        className="onboarding-stack"
        onSubmit={form.handleSubmit((value) => mutation.mutate(value))}
      >
        <FormSection
          title="1. Commercial mapping"
          description="Select the client chain that this project inherits."
        >
          <Field label="Client">
            <select {...form.register("client_id")}>
              <option value="">Select client</option>
              {clients.data?.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.display_name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Implementation">
            <select {...form.register("implementation_id")}>
              <option value="">Select implementation</option>
              {implementations.data?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Vendor">
            <select {...form.register("vendor_id")}>
              <option value="">Select vendor</option>
              {eligibleVendors?.map((vendor) => (
                <option key={vendor.id} value={vendor.id}>
                  {vendor.legal_name}
                </option>
              ))}
            </select>
          </Field>
        </FormSection>

        <FormSection title="2. Project details">
          <Field label="Project code">
            <input {...form.register("code")} />
          </Field>
          <Field label="Name">
            <input {...form.register("name")} />
          </Field>
          <Field label="Status">
            <select {...form.register("status")}>
              <option value="PLANNED">Planned</option>
              <option value="ACTIVE">Active</option>
              <option value="ON_HOLD">On hold</option>
              <option value="COMPLETED">Completed</option>
            </select>
          </Field>
          <Field label="Description">
            <textarea {...form.register("description")} rows={3} />
          </Field>
          <Field label="Technology stack (comma-separated)">
            <input {...form.register("technology_stack_text")} />
          </Field>
          <Field label="Start date">
            <input {...form.register("start_date")} type="date" />
          </Field>
          <Field label="End date" error={form.formState.errors.end_date?.message}>
            <input {...form.register("end_date")} type="date" />
          </Field>
        </FormSection>

        <FormSection title="3. Location and manager">
          <Field label="Location type">
            <select {...form.register("location_type")}>
              <option value="REMOTE">Remote</option>
              <option value="HYBRID">Hybrid</option>
              <option value="ONSITE">Onsite</option>
            </select>
          </Field>
          <Field label="Location city" error={form.formState.errors.location_city?.message}>
            <input {...form.register("location_city")} />
          </Field>
          <Field label="Location country (ISO-2)">
            <input {...form.register("location_country")} maxLength={2} />
          </Field>
          <Field label="Project manager name">
            <input {...form.register("manager_name")} />
          </Field>
          <Field label="Project manager email">
            <input {...form.register("manager_email")} type="email" />
          </Field>
          <Field label="Project manager phone">
            <input {...form.register("manager_phone")} />
          </Field>
        </FormSection>

        <div className="card form-actions">
          {mutation.error && (
            <p className="error" role="alert">
              {mutation.error.message}
            </p>
          )}
          <button type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? "Saving project…" : "Save project"}
          </button>
        </div>
      </form>
      <DocumentUpload
        owners={
          projects.data?.map((project) => ({
            id: project.id,
            label: `${project.code} · ${project.name}`,
          })) ?? []
        }
        ownerLabel="Project"
        documentTypes={["MSA", "PO", "OTHER_CONTRACT"]}
        onUpload={uploadProjectDocument}
      />
    </section>
  );
}

export function Workforce() {
  return (
    <>
      <nav className="section-nav" aria-label="Workforce onboarding">
        <NavLink to="/workforce/employees">Employees</NavLink>
        <NavLink to="/workforce/projects">Projects</NavLink>
      </nav>
      <Routes>
        <Route path="employees" element={<EmployeeOnboarding />} />
        <Route path="projects" element={<ProjectOnboarding />} />
        <Route index element={<Navigate to="employees" replace />} />
      </Routes>
    </>
  );
}
