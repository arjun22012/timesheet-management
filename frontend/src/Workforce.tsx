import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { Navigate, NavLink, Route, Routes } from "react-router";
import { z } from "zod";

import {
  assignWorker,
  attachIdentityDocument,
  confirmDocumentExpiry,
  createProject,
  deleteProject,
  deleteWorker,
  getProjectDeleteImpact,
  getWorkerPrivate,
  listClients,
  listImplementations,
  listProjectDocuments,
  listProjects,
  listNotSetUp,
  listStaff,
  listVendors,
  listWorkerAssignments,
  listWorkerDocuments,
  listWorkers,
  setUpWorker,
  type NotSetUpPerson,
  scanIdentityDocument,
  updateProject,
  updateWorker,
  uploadProjectDocument,
  type DocumentUploadResult,
  type IdentityProposedFields,
  type Project,
  type Worker,
} from "./api";
import { useAuth } from "./auth";
import { companyWorkerVisible } from "./peopleScope";
import { canReadPrivateDetails, PRIVATE_DETAILS_NOTE } from "./privateDetails";
import {
  FeatureConfirmDialog,
  FeatureDialog,
  FeatureHub,
  FeatureManageableRecords,
  formatFeatureCode,
  type FeatureTile,
} from "./FeatureWorkspace";
import { matchesType, personType } from "./platformData";
import { TypeFilter } from "./platformUi";
import { PhoneInput } from "./PhoneInput";
import { isSavedPhone } from "./phone";
import { OpenStoredDocumentButton, StoredDocumentList } from "./StoredDocuments";
import { uploadSizeError } from "./uploadLimits";
import { COMPANY_LIST_TYPE_OPTIONS, workforceTypeLabel } from "./workforceTypes";

const FORM_FILLABLE_KEYS = [
  "legal_first_name",
  "legal_last_name",
  "country",
  "passport_number",
  "passport_expiry_date",
  "visa_status",
  "visa_expiry_date",
] as const;

const FIELD_LABELS: Record<string, string> = {
  legal_first_name: "Legal first name",
  legal_last_name: "Legal last name",
  full_name: "Full name (review)",
  country: "Country (ISO-2)",
  passport_number: "Passport number",
  passport_expiry_date: "Passport expiry",
  visa_status: "Visa status",
  visa_expiry_date: "Visa expiry",
  visa_document_number: "Visa / document number (review)",
  date_of_birth: "Date of birth (review)",
  nationality: "Nationality (review)",
  sex: "Sex (review)",
  place_of_birth: "Place of birth (review)",
};

function isFormFillableKey(key: string): key is (typeof FORM_FILLABLE_KEYS)[number] {
  return (FORM_FILLABLE_KEYS as readonly string[]).includes(key);
}

const phone = z
  .string()
  .refine((value) => !value || isSavedPhone(value), "Use a valid phone number for the selected country")
  .or(z.literal(""));
const projectSchema = z
  .object({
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
  beforeGrid,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  beforeGrid?: React.ReactNode;
}) {
  return (
    <section className="gft-surface card form-section">
      <div className="form-section-heading">
        <h2>{title}</h2>
        {description && <p className="muted">{description}</p>}
      </div>
      {beforeGrid}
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
  reviewHiddenNote,
  onExpiryConfirmed,
  onFieldsProposed,
  allowDraftScan = false,
  getCurrentFieldValue,
  listKind,
  canOpenUploaded,
}: {
  owners: { id: string; label: string }[];
  ownerLabel: string;
  documentTypes: string[];
  onUpload: (ownerId: string, documentType: string, file: File) => Promise<DocumentUploadResult>;
  supportsExpiryReview?: boolean;
  reviewHiddenNote?: string;
  onExpiryConfirmed?: (
    ownerId: string,
    documentType: string,
    expiryDate: string,
    appliedFields: IdentityProposedFields,
  ) => void;
  onFieldsProposed?: (fields: IdentityProposedFields, documentType: string) => void;
  allowDraftScan?: boolean;
  getCurrentFieldValue?: (key: string) => string | undefined;
  listKind: "worker" | "project";
  canOpenUploaded: boolean;
}) {
  const queryClient = useQueryClient();
  const [ownerId, setOwnerId] = useState("");
  const [documentType, setDocumentType] = useState(documentTypes[0]);
  const [file, setFile] = useState<File | null>(null);
  const [expiryDate, setExpiryDate] = useState("");
  const [reviewReason, setReviewReason] = useState("Verified against source document");
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [editedFields, setEditedFields] = useState<IdentityProposedFields>({});
  const [formApplied, setFormApplied] = useState(false);

  const stored = useQuery({
    queryKey: ["stored-documents", listKind, ownerId],
    queryFn: () =>
      listKind === "project" ? listProjectDocuments(ownerId) : listWorkerDocuments(ownerId),
    enabled: Boolean(ownerId),
  });

  const mutation = useMutation({
    mutationFn: () => {
      if (!file) throw new Error("Choose a photo or PDF first");
      const sizeError = uploadSizeError(file);
      if (sizeError) throw new Error(sizeError);
      if (ownerLabel.toLowerCase() === "employee" && !ownerId) {
        throw new Error("Select employee");
      }
      if (ownerId) return onUpload(ownerId, documentType, file);
      if (allowDraftScan) return scanIdentityDocument(documentType, file);
      throw new Error(`Select ${ownerLabel.toLowerCase()} and a file`);
    },
    onSuccess: (result) => {
      if (ownerId) {
        void queryClient.invalidateQueries({ queryKey: ["stored-documents", listKind, ownerId] });
      }
      const proposed = result.extraction?.proposed_expiry_date;
      if (proposed) setExpiryDate(proposed.slice(0, 10));
      const fields = result.extraction?.proposed_fields ?? {};
      setEditedFields({ ...fields });
      const defaults = Object.keys(fields).filter((key) => {
        if (!isFormFillableKey(key) && !["date_of_birth", "nationality", "full_name", "sex", "place_of_birth", "visa_document_number"].includes(key)) {
          return false;
        }
        const current = getCurrentFieldValue?.(key)?.trim() ?? "";
        // Prefer filling empty form fields; leave already-typed values unchecked.
        return !current;
      });
      // Always offer expiry-linked form keys when present even if empty-filter missed them.
      const expiryKey =
        documentType === "PASSPORT"
          ? "passport_expiry_date"
          : documentType === "VISA"
            ? "visa_expiry_date"
            : null;
      if (expiryKey && fields[expiryKey] && !defaults.includes(expiryKey)) {
        const current = getCurrentFieldValue?.(expiryKey)?.trim() ?? "";
        if (!current) defaults.push(expiryKey);
      }
      setSelectedKeys(defaults.filter((key) => key in fields));
      setFormApplied(false);
    },
  });

  const selectedAppliedFields = (): IdentityProposedFields => {
    const out: IdentityProposedFields = {};
    for (const key of selectedKeys) {
      const value = editedFields[key]?.trim();
      if (value) out[key] = value;
    }
    return out;
  };

  const confirmation = useMutation({
    mutationFn: async () => {
      if (!mutation.data || !expiryDate || reviewReason.trim().length < 3) {
        throw new Error("Enter the verified expiry date and a short review note");
      }
      const applied = selectedAppliedFields();
      if (ownerId) {
        // Draft scans need attaching before confirm can write private details.
        const alreadyOwned = Boolean(ownerId);
        if (alreadyOwned) {
          try {
            await attachIdentityDocument(ownerId, mutation.data.document.id);
          } catch {
            // Already attached worker uploads are fine; ignore 409/no-op failures below.
          }
        }
      }
      return confirmDocumentExpiry(
        mutation.data.document.id,
        expiryDate,
        reviewReason,
        Object.fromEntries(
          Object.entries(applied).filter(([key]) => isFormFillableKey(key)),
        ),
      );
    },
    onSuccess: () => {
      const applied = selectedAppliedFields();
      if (ownerId && expiryDate) {
        onExpiryConfirmed?.(ownerId, documentType, expiryDate, applied);
      }
    },
  });

  const proposedEntries = Object.entries(editedFields);

  return (
    <section className="gft-surface card form-section upload-card">
      <div className="form-section-heading">
        <h2>{ownerLabel.toLowerCase() === "project" ? "Contract documents" : "Identity document upload"}</h2>
        <p className="muted">
          {ownerLabel.toLowerCase() === "project"
            ? "JPEG/PNG/PDF under 5 MB."
            : "JPEG/PNG/PDF under 5 MB. Review extracted fields before apply."}
        </p>
      </div>
      <div className="form-grid">
        <Field label={ownerLabel}>
          <select value={ownerId} onChange={(event) => setOwnerId(event.target.value)}>
            <option value="">
              {allowDraftScan && ownerLabel.toLowerCase() !== "employee"
                ? "Fill form first (no employee yet)"
                : ownerLabel.toLowerCase() === "employee"
                  ? "Select employee"
                  : "Select"}
            </option>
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
                {type === "PASSPORT"
                  ? "Passport"
                  : type === "VISA"
                    ? "Visa"
                    : type === "MSA"
                      ? "MSA — Master Service Agreement"
                      : type === "PO"
                        ? "PO — Purchase Order"
                        : type === "OTHER_CONTRACT"
                          ? "Other contract"
                          : type}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label={
            documentType === "PASSPORT"
              ? "Passport photo"
              : documentType === "VISA"
                ? "Visa photo"
                : "File"
          }
        >
          <input
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,image/*"
            capture="environment"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </Field>
        <button type="button" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
          {mutation.isPending ? "Extracting…" : "Upload and extract details"}
        </button>
      </div>
      {mutation.error && (
        <p className="error" role="alert">
          {mutation.error.message}
        </p>
      )}
      {ownerId ? (
        <StoredDocumentList
          documents={stored.data?.documents ?? []}
          hiddenCount={stored.data?.hidden_count ?? 0}
          hiddenNote={
            listKind === "worker"
              ? "Some passport or visa files are hidden for your role."
              : undefined
          }
          emptyMessage={stored.isLoading ? "Loading files…" : "No files uploaded yet."}
        />
      ) : null}
      {mutation.data && (
        <div className="manual-review" role="status">
          <p className="success-note">
            Upload validated ({mutation.data.document.detected_mime}).
            {mutation.data.extraction?.provider
              ? ` Extraction provider: ${mutation.data.extraction.provider}.`
              : ""}
          </p>
          <OpenStoredDocumentButton
            documentId={mutation.data.document.id}
            allowed={canOpenUploaded}
          />
          {reviewHiddenNote && <p className="muted">{reviewHiddenNote}</p>}
          {supportsExpiryReview && mutation.data.extraction && (
            <>
              <p>
                Suggested expiry:{" "}
                <strong>
                  {mutation.data.extraction.proposed_expiry_date ?? "Not detected — enter manually"}
                </strong>
                {" · "}
                Confidence: <strong>{mutation.data.extraction.confidence}</strong>
              </p>
              {proposedEntries.length > 0 ? (
                <div className="proposal-panel">
                  <p>
                    Proposed form fields — tick to include, edit values if needed, then apply to the
                    open form or confirm onto the employee record. Already-filled form values stay
                    unchecked by default.
                  </p>
                  <ul className="proposal-list">
                    {proposedEntries.map(([key, value]) => {
                      const checked = selectedKeys.includes(key);
                      const current = getCurrentFieldValue?.(key)?.trim() ?? "";
                      return (
                        <li key={key} className="proposal-row">
                          <label className="proposal-check">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(event) => {
                                setSelectedKeys((prev) =>
                                  event.target.checked
                                    ? [...prev, key]
                                    : prev.filter((item) => item !== key),
                                );
                              }}
                            />
                            <span>{FIELD_LABELS[key] ?? key}</span>
                          </label>
                          <input
                            value={value}
                            onChange={(event) =>
                              setEditedFields((prev) => ({ ...prev, [key]: event.target.value }))
                            }
                          />
                          {current && current !== value && (
                            <small className="muted">Form currently: {current}</small>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  <div className="form-actions inline-actions">
                    <button
                      type="button"
                      onClick={() => {
                        const applied = selectedAppliedFields();
                        onFieldsProposed?.(applied, documentType);
                        setFormApplied(true);
                      }}
                      disabled={selectedKeys.length === 0}
                    >
                      Apply selected to form
                    </button>
                    {formApplied && (
                      <p className="success-note" role="status">
                        Selected fields copied into the employee form. Review before saving.
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <p className="muted">
                  No identity fields were detected automatically. Enter expiry manually below.
                </p>
              )}
              <div className="form-grid compact">
                <Field label="Confirm expiry date">
                  <input
                    type="date"
                    value={expiryDate}
                    onChange={(event) => setExpiryDate(event.target.value)}
                  />
                </Field>
                <Field label="Review note">
                  <input
                    value={reviewReason}
                    onChange={(event) => setReviewReason(event.target.value)}
                  />
                </Field>
                <button
                  type="button"
                  disabled={confirmation.isPending || !ownerId}
                  onClick={() => confirmation.mutate()}
                >
                  {confirmation.isPending
                    ? "Saving…"
                    : ownerId
                      ? "Confirm and apply to employee"
                      : "Select employee to confirm"}
                </button>
              </div>
              {confirmation.isSuccess && (
                <p className="success-note">
                  Extraction confirmed. Selected fields were written to the employee record.
                </p>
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
  const { session } = useAuth();
  const role = (session?.membershipRole ?? "").toUpperCase();
  const canManageWorkers = role === "COMPANY_ADMIN" || role === "OPERATIONS_MANAGER";
  const canReadPrivate = canReadPrivateDetails(session);
  const [activeFeature, setActiveFeature] = useState<string | null>("list");
  const [editingWorkerId, setEditingWorkerId] = useState<string | null>(null);
  const [pendingDeleteWorkerId, setPendingDeleteWorkerId] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [setupPerson, setSetupPerson] = useState<NotSetUpPerson | null>(null);
  const [setupNumber, setSetupNumber] = useState("");
  const queryClient = useQueryClient();
  // P1-1: defer workforce masters until a hub tile needs them.
  const needWorkers = true;
  const needProjects = canManageWorkers;
  const workers = useQuery({
    queryKey: ["acme-demo", "workers"],
    queryFn: listWorkers,
    enabled: needWorkers,
  });
  // An employee record has no Type of its own; it comes from the sign-in with the same email.
  const email = session?.email ?? "";
  const staff = useQuery({
    queryKey: ["staff", email, session?.tenantSlug],
    queryFn: () => listStaff(email),
    enabled: canManageWorkers && Boolean(email && session?.tenantSlug),
  });
  const notSetUp = useQuery({
    queryKey: ["workers", "not-set-up", session?.tenantSlug],
    queryFn: listNotSetUp,
    enabled: canManageWorkers,
  });
  const setupMutation = useMutation({
    mutationFn: () => {
      if (!setupPerson) throw new Error("No person selected");
      return setUpWorker(setupPerson.membership_id, setupNumber.trim());
    },
    onSuccess: () => {
      setSetupPerson(null);
      void queryClient.invalidateQueries({ queryKey: ["acme-demo", "workers"] });
      void queryClient.invalidateQueries({ queryKey: ["workers", "not-set-up"] });
    },
  });
  const signIns = new Map((staff.data ?? []).map((row) => [row.email.toLowerCase(), row]));
  const signInOf = (worker: Worker) => signIns.get(worker.work_email.toLowerCase());
  const projects = useQuery({
    queryKey: ["acme-demo", "projects"],
    queryFn: listProjects,
    enabled: canManageWorkers && needProjects,
  });
  const assignments = useQuery({
    queryKey: ["worker-assignments", session?.tenantSlug],
    queryFn: listWorkerAssignments,
    enabled: canManageWorkers,
  });
  const projectWorkerIds = new Set(
    (assignments.data ?? [])
      .filter((row) => row.project_id === projectFilter)
      .map((row) => row.worker_id),
  );
  const editForm = useForm<{
    employee_number: string;
    legal_first_name: string;
    legal_last_name: string;
    preferred_name: string;
    work_email: string;
    phone: string;
    status: "DRAFT" | "ACTIVE" | "INACTIVE";
  }>({
    defaultValues: {
      employee_number: "",
      legal_first_name: "",
      legal_last_name: "",
      preferred_name: "",
      work_email: "",
      phone: "",
      status: "ACTIVE",
    },
  });
  const editingWorker = workers.data?.find((item) => item.id === editingWorkerId);
  const editingStatusLocked = editingWorker?.status === "ACTIVE";
  const updateMutation = useMutation({
    mutationFn: (value: {
      employee_number: string;
      legal_first_name: string;
      legal_last_name: string;
      preferred_name: string;
      work_email: string;
      phone: string;
      status: "DRAFT" | "ACTIVE" | "INACTIVE";
    }) => {
      if (!editingWorkerId) throw new Error("No employee selected");
      const { status, ...rest } = value;
      return updateWorker(editingWorkerId, {
        ...rest,
        preferred_name: value.preferred_name || null,
        phone: value.phone || null,
        ...(editingStatusLocked ? {} : { status }),
      });
    },
    onSuccess: () => {
      setEditingWorkerId(null);
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "workers"] });
      setActiveFeature("list");
    },
  });
  const deleteWorkerMutation = useMutation({
    mutationFn: (id: string) => deleteWorker(id),
    onSuccess: () => {
      setPendingDeleteWorkerId(null);
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "workers"] });
    },
  });
  const pendingDeleteWorker = workers.data?.find((item) => item.id === pendingDeleteWorkerId);
  const openEditEmployee = (id: string) => {
    const item = workers.data?.find((row: Worker) => row.id === id);
    if (!item) return;
    setEditingWorkerId(id);
    editForm.reset({
      employee_number: item.employee_number,
      legal_first_name: item.legal_first_name,
      legal_last_name: item.legal_last_name,
      preferred_name: item.preferred_name ?? "",
      work_email: item.work_email,
      phone: item.phone ?? "",
      status: (item.status as "DRAFT" | "ACTIVE" | "INACTIVE") || "ACTIVE",
    });
    updateMutation.reset();
    setActiveFeature("edit");
  };
  const assignment = useForm<AssignmentForm>({
    resolver: zodResolver(assignmentSchema),
    defaultValues: { worker_id: "", project_id: "", role_title: "", start_date: "", end_date: "" },
  });
  const selectedWorkerId = useWatch({ control: assignment.control, name: "worker_id" });
  const privateDetails = useQuery({
    queryKey: ["worker-private", selectedWorkerId],
    queryFn: () => getWorkerPrivate(selectedWorkerId),
    enabled: canReadPrivate && Boolean(selectedWorkerId),
  });
  const privateData = canReadPrivate ? privateDetails.data : undefined;
  useEffect(() => {
    if (!privateData?.visa_expiry_date) return;
    assignment.setValue("end_date", privateData.visa_expiry_date.slice(0, 10));
  }, [privateData, assignment]);
  const assignmentMutation = useMutation({
    mutationFn: (value: AssignmentForm) =>
      assignWorker({ ...value, end_date: value.end_date || null }),
    onSuccess: () => {
      assignment.reset();
      void queryClient.invalidateQueries({ queryKey: ["worker-assignments"] });
    },
  });
  if (!canManageWorkers) {
    return (
      <section className="onboarding-flow page-stack">
        <div className="page-heading">
          <h1>Employee compliance</h1>
        </div>
        <div className="feature-onpage-list">
          {workers.isLoading && <p className="muted">Loading employees…</p>}
          {workers.error && <p className="error">{(workers.error as Error).message}</p>}
          {!workers.isLoading && (
            <FeatureManageableRecords
              label="Current employees"
              emptyMessage="No employees on file yet."
              searchPlaceholder="Search employees"
              records={(workers.data ?? [])
                .filter((worker) => companyWorkerVisible(worker, staff.data))
                .map((worker) => ({
                id: worker.id,
                title: `${worker.legal_first_name} ${worker.legal_last_name}`,
                meta: [
                  { label: "Number", value: worker.employee_number },
                  { label: "Status", value: formatFeatureCode(worker.status) },
                ],
              }))}
            />
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="onboarding-flow page-stack">
      <div className="page-heading">
        <h1>Employee onboarding</h1>
      </div>

      <FeatureHub
        tiles={
          [
            {
              id: "allocate",
              title: "Project allocation",
              description: "Assign",
            },
          ] satisfies FeatureTile[]
        }
        activeId={activeFeature}
        onSelect={(id) => {
          setEditingWorkerId(null);
          setActiveFeature(id);
        }}
      />

      <div className="feature-onpage-list">
        {workers.isLoading && <p className="muted">Loading employees…</p>}
        {workers.error && (
          <p className="error" role="alert">
            {(workers.error as Error).message}
          </p>
        )}
        {notSetUp.error && (
          <p className="error" role="alert">
            {(notSetUp.error as Error).message}
          </p>
        )}
        {!notSetUp.isLoading && (notSetUp.data?.length ?? 0) > 0 && (
          <FeatureManageableRecords
            label="Not set up"
            emptyMessage="Everyone active already has an employee record."
            searchPlaceholder="Search people who are not set up"
            rowActions={(id) => {
              const person = notSetUp.data?.find((row) => row.membership_id === id);
              if (!person) return null;
              return (
                <button
                  type="button"
                  onClick={() => {
                    setupMutation.reset();
                    setSetupPerson(person);
                    setSetupNumber(person.employee_number);
                  }}
                >
                  Set up
                </button>
              );
            }}
            records={(notSetUp.data ?? [])
              .filter((person) => !typeFilter || person.workforce_type === typeFilter)
              .map((person) => ({
                id: person.membership_id,
                title: person.display_name,
                meta: [
                  { label: "Status", value: "Not set up" },
                  { label: "Email", value: person.email },
                  { label: "Type", value: workforceTypeLabel(person.workforce_type) },
                  { label: "Missing", value: person.missing.join(", ") },
                ],
              }))}
          />
        )}
        {!workers.isLoading && (
          <FeatureManageableRecords
            label="Current employees"
            onEdit={openEditEmployee}
            onDelete={setPendingDeleteWorkerId}
            busyId={deleteWorkerMutation.isPending ? pendingDeleteWorkerId : null}
            searchPlaceholder="Search employees"
            filters={
              <>
                {staff.data && (
                  <TypeFilter
                    value={typeFilter}
                    onChange={setTypeFilter}
                    options={COMPANY_LIST_TYPE_OPTIONS}
                  />
                )}
                {canManageWorkers && (
                  <label className="field">
                    <span>Project</span>
                    <select
                      value={projectFilter}
                      onChange={(event) => setProjectFilter(event.target.value)}
                    >
                      <option value="">All employees</option>
                      {(projects.data ?? []).map((project) => (
                        <option key={project.id} value={project.id}>
                          {project.name} ({project.code})
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {canManageWorkers && projectFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      assignment.reset({
                        worker_id: "",
                        project_id: projectFilter,
                        role_title: "",
                        start_date: "",
                        end_date: "",
                      });
                      setActiveFeature("allocate");
                    }}
                  >
                    Add employee to this project
                  </button>
                )}
              </>
            }
            emptyMessage={
              projectFilter
                ? "No employee is on this project yet."
                : typeFilter
                  ? "No employee has this type."
                  : undefined
            }
            records={workers.data
              ?.filter((worker) => companyWorkerVisible(worker, staff.data))
              .filter((worker) => matchesType(signInOf(worker), typeFilter))
              .filter((worker) => !projectFilter || projectWorkerIds.has(worker.id))
              .map((worker) => {
                const type = personType(signInOf(worker));
                return {
                  id: worker.id,
                  title: `${worker.legal_first_name} ${worker.legal_last_name}`,
                  meta: [
                    { label: "Number", value: worker.employee_number },
                    { label: "Status", value: formatFeatureCode(worker.status) },
                    { label: "Email", value: worker.work_email },
                    ...(type ? [{ label: "Type", value: workforceTypeLabel(type) }] : []),
                  ],
                };
              })}
          />
        )}
      </div>

      <FeatureDialog
        open={Boolean(setupPerson)}
        title="Set up employee"
        onClose={() => {
          if (setupMutation.isPending) return;
          setSetupPerson(null);
        }}
      >
        {setupPerson && (
          <form
            className="form-grid"
            onSubmit={(event) => {
              event.preventDefault();
              setupMutation.mutate();
            }}
          >
            <p className="form-span">
              Review these details, then create the employee record. Unknown address, passport and
              visa stay empty.
            </p>
            <Field label="Name">
              <input value={`${setupPerson.legal_first_name} ${setupPerson.legal_last_name}`} readOnly />
            </Field>
            <Field label="Email">
              <input value={setupPerson.email} readOnly />
            </Field>
            <Field label="Phone">
              <input value={setupPerson.phone ?? ""} readOnly />
            </Field>
            <Field label="Employee number">
              <input
                value={setupNumber}
                onChange={(event) => setSetupNumber(event.target.value)}
                required
                minLength={2}
              />
            </Field>
            {setupPerson.address_hidden ? (
              <p className="muted form-span">{PRIVATE_DETAILS_NOTE}</p>
            ) : (
              <Field label="Address">
                <input
                  value={[
                    setupPerson.address_line1,
                    setupPerson.city,
                    setupPerson.region,
                    setupPerson.postal_code,
                    setupPerson.country,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                  readOnly
                />
              </Field>
            )}
            <p className="muted form-span">Still empty: {setupPerson.missing.join(", ")}.</p>
            {setupMutation.error && (
              <p className="error form-span" role="alert">
                {setupMutation.error.message}
              </p>
            )}
            <button type="submit" disabled={setupMutation.isPending || setupNumber.trim().length < 2}>
              {setupMutation.isPending ? "Creating record…" : "Create employee record"}
            </button>
          </form>
        )}
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "edit"}
        title="Edit employee"
        onClose={() => {
          setActiveFeature("list");
          setEditingWorkerId(null);
        }}
      >
        <form
          className="form-grid"
          onSubmit={editForm.handleSubmit((value) => {
            if (value.phone && !isSavedPhone(value.phone) && value.phone !== (editingWorker?.phone ?? "")) {
              editForm.setError("phone", {
                message: "Use a valid phone number for the selected country",
              });
              return;
            }
            updateMutation.mutate(value);
          })}
        >
          <Field label="Employee number">
            <input {...editForm.register("employee_number")} />
          </Field>
          <Field label="Status">
            {editingStatusLocked ? (
              <>
                <input value="Active" disabled readOnly />
                <p className="muted">Use Deactivate on the list to set Inactive.</p>
              </>
            ) : (
              <select {...editForm.register("status")}>
                <option value="DRAFT">Draft</option>
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
              </select>
            )}
          </Field>
          <Field label="Legal first name">
            <input {...editForm.register("legal_first_name")} />
          </Field>
          <Field label="Legal last name">
            <input {...editForm.register("legal_last_name")} />
          </Field>
          <Field label="Preferred name">
            <input {...editForm.register("preferred_name")} />
          </Field>
          <Field label="Work email">
            <input {...editForm.register("work_email")} type="email" />
          </Field>
          <Field label="Phone" error={editForm.formState.errors.phone?.message}>
            <Controller
              name="phone"
              control={editForm.control}
              render={({ field }) => (
                <PhoneInput
                  label="Phone"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                />
              )}
            />
          </Field>
          {updateMutation.error && (
            <p className="error" role="alert">
              {updateMutation.error.message}
            </p>
          )}
          {updateMutation.isSuccess && <p className="success-note">Employee updated.</p>}
          <button type="submit" disabled={updateMutation.isPending}>
            {updateMutation.isPending ? "Saving…" : "Save employee"}
          </button>
        </form>
      </FeatureDialog>

      <FeatureConfirmDialog
        open={Boolean(pendingDeleteWorkerId)}
        title="Deactivate employee"
        description={
          pendingDeleteWorker
            ? `Mark ${pendingDeleteWorker.legal_first_name} ${pendingDeleteWorker.legal_last_name} (${pendingDeleteWorker.employee_number}) as inactive? History and assignments are kept.`
            : "Mark this employee as inactive?"
        }
        confirmLabel="Deactivate"
        busy={deleteWorkerMutation.isPending}
        error={deleteWorkerMutation.error?.message}
        onConfirm={() => {
          if (pendingDeleteWorkerId) deleteWorkerMutation.mutate(pendingDeleteWorkerId);
        }}
        onClose={() => {
          if (!deleteWorkerMutation.isPending) {
            setPendingDeleteWorkerId(null);
            deleteWorkerMutation.reset();
          }
        }}
      />

      <FeatureDialog
        open={activeFeature === "allocate"}
        title="Project allocation"
        onClose={() => setActiveFeature("list")}
        wide
      >
      <form
        className="assignment-card"
        onSubmit={assignment.handleSubmit((value) => assignmentMutation.mutate(value))}
      >
        <div className="form-grid">
          <Field label="Employee">
            <select {...assignment.register("worker_id")} required>
              <option value="">Select employee</option>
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
                <p className="error">{(privateDetails.error as Error).message}</p>
              )}
            </div>
          )}
          <Field label="Project">
            <select {...assignment.register("project_id")}>
              <option value="">Select project</option>
              {projects.data?.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name} ({project.code})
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
      </FeatureDialog>
    </section>
  );
}

function ProjectOnboarding() {
  const queryClient = useQueryClient();
  const [activeFeature, setActiveFeature] = useState<string | null>("list");
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const wantPartyLabels = true;
  const clients = useQuery({
    queryKey: ["acme-demo", "clients"],
    queryFn: listClients,
    enabled: wantPartyLabels,
  });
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
      location_country: "US",
      manager_phone: "",
    },
  });
  const selectedClient = useWatch({ control: form.control, name: "client_id" });
  const selectedImplementation = useWatch({ control: form.control, name: "implementation_id" });
  const implementations = useQuery({
    queryKey: ["acme-demo", "implementations"],
    queryFn: () => listImplementations(),
    enabled: wantPartyLabels,
  });
  const vendors = useQuery({
    queryKey: ["acme-demo", "vendors"],
    queryFn: listVendors,
    enabled: wantPartyLabels,
  });
  const projects = useQuery({
    queryKey: ["acme-demo", "projects"],
    queryFn: listProjects,
  });
  const eligibleVendors = vendors.data?.filter(
    (vendor) =>
      (!selectedClient || vendor.client_id === selectedClient || vendor.client_id == null) &&
      (!selectedImplementation ||
        vendor.implementation_id === selectedImplementation ||
        vendor.implementation_id == null),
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
    technology_stack_text: "",
  };
  const mutation = useMutation({
    mutationFn: (value: ProjectForm) => {
      const payload = {
        ...value,
        client_id: value.client_id || null,
        implementation_id: value.implementation_id || null,
        vendor_id: value.vendor_id || null,
        technology_stack: value.technology_stack_text.split(",").map((item) => item.trim()).filter(Boolean),
        technology_stack_text: undefined,
        end_date: value.end_date || null,
      };
      return editingProjectId ? updateProject(editingProjectId, payload) : createProject(payload);
    },
    onSuccess: () => {
      form.reset(projectFormDefaults);
      setEditingProjectId(null);
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "projects"] });
      setActiveFeature("list");
    },
  });
  const openCreateProject = () => {
    setEditingProjectId(null);
    form.reset(projectFormDefaults);
    mutation.reset();
    setActiveFeature("project");
  };
  const openEditProject = (id: string) => {
    const item = projects.data?.find((row: Project) => row.id === id);
    if (!item) return;
    setEditingProjectId(id);
    form.reset({
      client_id: item.client_id ?? "",
      implementation_id: item.implementation_id ?? "",
      vendor_id: item.vendor_id ?? "",
      code: item.code,
      name: item.name,
      description: item.description ?? "",
      technology_stack_text: (item.technology_stack ?? []).join(", "),
      status: (item.status as ProjectForm["status"]) || "PLANNED",
      start_date: item.start_date ? item.start_date.slice(0, 10) : "",
      end_date: item.end_date ? item.end_date.slice(0, 10) : "",
      location_type: (item.location_type as ProjectForm["location_type"]) || "REMOTE",
      location_city: item.location_city ?? "",
      location_country: item.location_country || "US",
      manager_name: item.manager_name ?? "",
      manager_email: item.manager_email ?? "",
      manager_phone: item.manager_phone ?? "",
    });
    mutation.reset();
    setActiveFeature("project");
  };
  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteProject(id),
    onSuccess: () => {
      setPendingDeleteId(null);
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "projects"] });
      queryClient.invalidateQueries({ queryKey: ["project-party-links"] });
      queryClient.invalidateQueries({ queryKey: ["timesheet-assignments"] });
      queryClient.invalidateQueries({ queryKey: ["timesheet-setups"] });
      queryClient.invalidateQueries({ queryKey: ["timesheets"] });
    },
  });
  const projectDeleteImpact = useQuery({
    queryKey: ["project-delete-impact", pendingDeleteId],
    queryFn: () => getProjectDeleteImpact(pendingDeleteId!),
    enabled: Boolean(pendingDeleteId),
  });
  const pendingDelete = projects.data?.find((item: Project) => item.id === pendingDeleteId);
  const selectedProject = projects.data?.find((item: Project) => item.id === selectedProjectId);
  const clientLabel = (id: string | null | undefined) => {
    if (!id) return "—";
    const match = clients.data?.find((item) => item.id === id);
    return match?.display_name || match?.legal_name || "—";
  };
  const implementationLabel = (id: string | null | undefined) => {
    if (!id) return "—";
    return implementations.data?.find((item) => item.id === id)?.name || "—";
  };
  const vendorLabel = (id: string | null | undefined) => {
    if (!id) return "—";
    return vendors.data?.find((item) => item.id === id)?.legal_name || "—";
  };
  const displayDate = (value: string | null | undefined) =>
    value ? value.slice(0, 10) : "—";
  return (
    <section className="onboarding-flow page-stack">
      <div className="page-heading">
        <h1>Projects</h1>
      </div>
      <FeatureHub
        tiles={
          [
            {
              id: "docs",
              title: "Contract documents",
              description: "Upload",
            },
          ] satisfies FeatureTile[]
        }
        activeId={activeFeature}
        onSelect={setActiveFeature}
      />
      <div className="feature-onpage-list">
        {projects.isLoading && <p className="muted">Loading projects…</p>}
        {projects.error && (
          <p className="error" role="alert">
            {projects.error.message}
          </p>
        )}
        {!projects.isLoading && (
          <FeatureManageableRecords
            label="Current projects"
            emptyMessage="No projects yet. Add a project to get started."
            addLabel="Add project"
            searchPlaceholder="Search projects"
            onAdd={openCreateProject}
            onOpen={setSelectedProjectId}
            onEdit={openEditProject}
            onDelete={setPendingDeleteId}
            busyId={deleteMutation.isPending ? pendingDeleteId : null}
            records={projects.data?.map((project) => ({
              id: project.id,
              title: project.name,
              meta: [
                { label: "Code", value: project.code },
                { label: "Status", value: formatFeatureCode(project.status) },
                { label: "Client", value: clientLabel(project.client_id) },
              ],
            }))}
          />
        )}
        <p className="muted">
          Select a project name to view full details. Map clients, vendors, and implementation
          partners on Operations → Mapping → Project party map.
        </p>
      </div>
      <FeatureDialog
        open={Boolean(selectedProject)}
        title={selectedProject ? selectedProject.name : "Project details"}
        description={
          selectedProject
            ? `${selectedProject.code} · ${formatFeatureCode(selectedProject.status)}`
            : undefined
        }
        onClose={() => setSelectedProjectId(null)}
        wide
      >
        {selectedProject ? (
          <dl className="feature-detail-grid">
            {(
              [
                { label: "Code", value: selectedProject.code },
                { label: "Status", value: formatFeatureCode(selectedProject.status) },
                {
                  label: "Description",
                  value: selectedProject.description || "—",
                  wide: true,
                },
                {
                  label: "Technology stack",
                  value:
                    selectedProject.technology_stack?.length
                      ? selectedProject.technology_stack.join(", ")
                      : "—",
                  wide: true,
                },
                { label: "Start date", value: displayDate(selectedProject.start_date) },
                { label: "End date", value: displayDate(selectedProject.end_date) },
                { label: "Client", value: clientLabel(selectedProject.client_id) },
                {
                  label: "Implementation",
                  value: implementationLabel(selectedProject.implementation_id),
                },
                { label: "Vendor", value: vendorLabel(selectedProject.vendor_id), wide: true },
                {
                  label: "Location",
                  value: [
                    selectedProject.location_type
                      ? formatFeatureCode(selectedProject.location_type)
                      : null,
                    selectedProject.location_city,
                    selectedProject.location_country,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "—",
                  wide: true,
                },
                { label: "Manager", value: selectedProject.manager_name || "—", wide: true },
                {
                  label: "Manager email",
                  value: selectedProject.manager_email || "—",
                  wide: true,
                },
                {
                  label: "Manager phone",
                  value: selectedProject.manager_phone || "—",
                  wide: true,
                },
              ] as const
            ).map((item) => (
              <div
                className={`feature-detail-item${"wide" in item && item.wide ? " is-wide" : ""}`}
                key={item.label}
              >
                <dt>{item.label}</dt>
                <dd>{item.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </FeatureDialog>
      <FeatureDialog
        open={activeFeature === "project"}
        title={editingProjectId ? "Edit project" : "Add project"}
        onClose={() => {
          setActiveFeature("list");
          setEditingProjectId(null);
        }}
        wide
      >
      <form
        className="onboarding-stack"
        onSubmit={form.handleSubmit((value) => mutation.mutate(value))}
      >
        <FormSection
          title="1. Parties (optional)"
          description="Leave blank and map later on Operations → Mapping → Project party map."
        >
          <Field label="Client (optional)">
            <select {...form.register("client_id")}>
              <option value="">None — map later</option>
              {clients.data?.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.display_name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Implementation (optional)">
            <select {...form.register("implementation_id")}>
              <option value="">None — map later</option>
              {implementations.data?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Vendor (optional)">
            <select {...form.register("vendor_id")}>
              <option value="">None — map later</option>
              {(eligibleVendors ?? vendors.data)?.map((vendor) => (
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
          <Field label="Technology stack (optional, comma-separated)">
            <input {...form.register("technology_stack_text")} />
          </Field>
          <Field label="Start date">
            <input {...form.register("start_date")} type="date" />
          </Field>
          <Field label="End date (optional)" error={form.formState.errors.end_date?.message}>
            <input {...form.register("end_date")} type="date" />
          </Field>
        </FormSection>

        <FormSection title="3. Job type and manager">
          <Field label="Job type">
            <select {...form.register("location_type")}>
              <option value="REMOTE">Remote</option>
              <option value="HYBRID">Hybrid</option>
              <option value="ONSITE">Onsite</option>
            </select>
          </Field>
          <Field label="City" error={form.formState.errors.location_city?.message}>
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
          <Field label="Project manager phone" error={form.formState.errors.manager_phone?.message}>
            <Controller
              name="manager_phone"
              control={form.control}
              render={({ field }) => (
                <PhoneInput
                  label="Project manager phone"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                />
              )}
            />
          </Field>
        </FormSection>

        <div className="gft-surface card form-actions">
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
      </FeatureDialog>
      <FeatureDialog
        open={activeFeature === "docs"}
        title="Contract documents"
        onClose={() => setActiveFeature("list")}
      >
      <DocumentUpload
        owners={
          projects.data?.map((project) => ({
            id: project.id,
            label: `${project.name} (${project.code})`,
          })) ?? []
        }
        ownerLabel="Project"
        documentTypes={["MSA", "PO", "OTHER_CONTRACT"]}
        onUpload={uploadProjectDocument}
        listKind="project"
        canOpenUploaded
      />
      </FeatureDialog>
      <FeatureConfirmDialog
        open={Boolean(pendingDeleteId)}
        title="Delete project"
        description={
          pendingDelete
            ? [
                `Delete ${pendingDelete.name} (${pendingDelete.code})?`,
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
        busy={deleteMutation.isPending || projectDeleteImpact.isLoading}
        error={
          deleteMutation.error?.message ||
          (projectDeleteImpact.error as Error | null)?.message
        }
        onConfirm={() => {
          if (!pendingDeleteId || projectDeleteImpact.isLoading) return;
          deleteMutation.mutate(pendingDeleteId);
        }}
        onClose={() => {
          if (deleteMutation.isPending) return;
          setPendingDeleteId(null);
          deleteMutation.reset();
        }}
      />
    </section>
  );
}

export function Workforce() {
  const { session } = useAuth();
  const role = (session?.membershipRole ?? "").toUpperCase();
  const canManageProjects = role === "COMPANY_ADMIN" || role === "OPERATIONS_MANAGER";

  return (
    <>
      <nav className="section-nav" aria-label="Workforce onboarding">
        <NavLink to="/workforce/employees">Employees</NavLink>
        {canManageProjects && <NavLink to="/workforce/projects">Projects</NavLink>}
      </nav>
      <Routes>
        <Route path="employees" element={<EmployeeOnboarding />} />
        {canManageProjects && <Route path="projects" element={<ProjectOnboarding />} />}
        <Route index element={<Navigate to="employees" replace />} />
        {!canManageProjects && <Route path="projects" element={<Navigate to="employees" replace />} />}
      </Routes>
    </>
  );
}
