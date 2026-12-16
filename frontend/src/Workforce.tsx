import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Navigate, NavLink, Route, Routes } from "react-router";
import { z } from "zod";

import {
  assignWorker,
  attachIdentityDocument,
  confirmDocumentExpiry,
  createProject,
  createWorker,
  deleteProject,
  deleteWorker,
  getProjectDeleteImpact,
  getWorkerPrivate,
  listClients,
  listImplementations,
  listProjects,
  listVendors,
  listWorkers,
  scanIdentityDocument,
  updateProject,
  updateWorker,
  uploadProjectDocument,
  uploadWorkerDocument,
  type DocumentUploadResult,
  type IdentityProposedFields,
  type Project,
  type Worker,
} from "./api";
import { useAuth } from "./auth";
import {
  FeatureConfirmDialog,
  FeatureDialog,
  FeatureHub,
  FeatureManageableRecords,
  formatFeatureCode,
  type FeatureTile,
} from "./FeatureWorkspace";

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

const PASSPORT_PHOTO_KEYS = ["passport_number", "passport_expiry_date"] as const;
const VISA_PHOTO_KEYS = ["visa_status", "visa_expiry_date"] as const;

type PhotoEntryMode = "locked" | "filled" | "manual";

function TravelDocPhotoScan({
  documentType,
  entryMode,
  onFilled,
  onFetchFailed,
  onUnlockManual,
  getCurrentFieldValue,
}: {
  documentType: "PASSPORT" | "VISA";
  entryMode: PhotoEntryMode;
  onFilled: (fields: IdentityProposedFields, coreFilled: boolean) => void;
  onFetchFailed: (reason: string) => void;
  onUnlockManual: () => void;
  getCurrentFieldValue: (key: string) => string | undefined;
}) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [filledLabels, setFilledLabels] = useState<string[]>([]);
  const coreKeys = documentType === "PASSPORT" ? PASSPORT_PHOTO_KEYS : VISA_PHOTO_KEYS;
  const mutation = useMutation({
    mutationFn: (file: File) => scanIdentityDocument(documentType, file),
    onSuccess: (result) => {
      const fields = result.extraction?.proposed_fields ?? {};
      const applied: IdentityProposedFields = {};
      const labels: string[] = [];
      for (const [key, value] of Object.entries(fields)) {
        if (!value) continue;
        if (!isFormFillableKey(key)) continue;
        const current = getCurrentFieldValue(key)?.trim() ?? "";
        if (current) continue;
        applied[key] = value;
        labels.push(FIELD_LABELS[key] ?? key);
      }
      const coreFilled = coreKeys.some((key) => Boolean(applied[key] || fields[key]));
      // Prefer applying extracted core values even when we tracked them via fields.
      for (const key of coreKeys) {
        const value = fields[key];
        if (!value) continue;
        const current = getCurrentFieldValue(key)?.trim() ?? "";
        if (current) continue;
        applied[key] = value;
        if (!labels.includes(FIELD_LABELS[key] ?? key)) {
          labels.push(FIELD_LABELS[key] ?? key);
        }
      }
      setFilledLabels(labels);
      if (!coreFilled) {
        onFetchFailed("Could not read passport/visa details from this image.");
        onFilled(applied, false);
        return;
      }
      onFilled(applied, true);
    },
    onError: (error) => {
      setFilledLabels([]);
      onFetchFailed(error.message || "Photo extraction failed.");
    },
  });

  const title = documentType === "PASSPORT" ? "Passport photo" : "Visa photo";
  const hint =
    documentType === "PASSPORT"
      ? "Required: upload a passport photo to fill number and expiry (names/country when present)."
      : "Required: upload a visa photo to fill status and expiry.";

  return (
    <div className="photo-scan-card">
      <div className="photo-scan-heading">
        <strong>{title}</strong>
        <p className="muted">{hint}</p>
      </div>
      <label className="photo-scan-input">
        <span>{mutation.isPending ? "Reading document…" : `Choose ${title.toLowerCase()}`}</span>
        <input
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,image/*"
          capture="environment"
          disabled={mutation.isPending}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            setFileName(file.name);
            setFilledLabels([]);
            mutation.mutate(file);
            // Allow re-selecting the same file later.
            event.target.value = "";
          }}
        />
      </label>
      {fileName && <p className="muted">Selected: {fileName}</p>}
      {mutation.isPending && <p className="muted">Extracting fields from image…</p>}
      {entryMode === "filled" && filledLabels.length > 0 && (
        <p className="success-note" role="status">
          Filled from photo: {filledLabels.join(", ")}. Those fields stay locked — re-scan to replace.
        </p>
      )}
      {(entryMode === "manual" || (mutation.isSuccess && filledLabels.length === 0) || mutation.isError) && (
        <div className="photo-scan-fallback">
          {(mutation.isError || (mutation.isSuccess && entryMode !== "filled")) && (
            <p className="error" role="alert">
              {mutation.error?.message ||
                "Could not fetch details from this photo. Enter them manually or try another image."}
            </p>
          )}
          {entryMode !== "manual" ? (
            <button type="button" className="ghost-ink" onClick={onUnlockManual}>
              Enter {documentType === "PASSPORT" ? "passport" : "visa"} details manually
            </button>
          ) : (
            <p className="success-note" role="status">
              Manual entry unlocked for {documentType === "PASSPORT" ? "passport" : "visa"} fields.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function DocumentUpload({
  owners,
  ownerLabel,
  documentTypes,
  onUpload,
  supportsExpiryReview = false,
  onExpiryConfirmed,
  onFieldsProposed,
  allowDraftScan = false,
  getCurrentFieldValue,
}: {
  owners: { id: string; label: string }[];
  ownerLabel: string;
  documentTypes: string[];
  onUpload: (ownerId: string, documentType: string, file: File) => Promise<DocumentUploadResult>;
  supportsExpiryReview?: boolean;
  onExpiryConfirmed?: (
    ownerId: string,
    documentType: string,
    expiryDate: string,
    appliedFields: IdentityProposedFields,
  ) => void;
  onFieldsProposed?: (fields: IdentityProposedFields, documentType: string) => void;
  allowDraftScan?: boolean;
  getCurrentFieldValue?: (key: string) => string | undefined;
}) {
  const [ownerId, setOwnerId] = useState("");
  const [documentType, setDocumentType] = useState(documentTypes[0]);
  const [file, setFile] = useState<File | null>(null);
  const [expiryDate, setExpiryDate] = useState("");
  const [reviewReason, setReviewReason] = useState("Verified against source document");
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [editedFields, setEditedFields] = useState<IdentityProposedFields>({});
  const [formApplied, setFormApplied] = useState(false);

  const mutation = useMutation({
    mutationFn: () => {
      if (!file) throw new Error("Choose a photo or PDF first");
      if (ownerId) return onUpload(ownerId, documentType, file);
      if (allowDraftScan) return scanIdentityDocument(documentType, file);
      throw new Error(`Select ${ownerLabel.toLowerCase()} and a file`);
    },
    onSuccess: (result) => {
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
        <h2>Identity document upload</h2>
        <p className="muted">JPEG/PNG/PDF up to 20 MB. Review extracted fields before apply.</p>
      </div>
      <div className="form-grid">
        <Field label={ownerLabel}>
          <select value={ownerId} onChange={(event) => setOwnerId(event.target.value)}>
            <option value="">{allowDraftScan ? "Fill form first (no employee yet)" : "Select"}</option>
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
  const [activeFeature, setActiveFeature] = useState<string | null>("list");
  const [editingWorkerId, setEditingWorkerId] = useState<string | null>(null);
  const [pendingDeleteWorkerId, setPendingDeleteWorkerId] = useState<string | null>(null);
  const queryClient = useQueryClient();
  // P1-1: defer workforce masters until a hub tile needs them.
  const needWorkers = true;
  const needProjects = activeFeature === "allocate";
  const workers = useQuery({
    queryKey: ["acme-demo", "workers"],
    queryFn: listWorkers,
    enabled: needWorkers,
  });
  const projects = useQuery({
    queryKey: ["acme-demo", "projects"],
    queryFn: listProjects,
    enabled: canManageWorkers && needProjects,
  });
  const [passportEntry, setPassportEntry] = useState<PhotoEntryMode>("locked");
  const [visaEntry, setVisaEntry] = useState<PhotoEntryMode>("locked");
  const form = useForm<WorkerForm>({
    resolver: zodResolver(workerSchema),
    defaultValues: {
      status: "DRAFT",
      preferred_name: "",
      phone: "",
      university: "",
      technology_skills_text: "General",
      address_line1: "1 Main Street",
      address_line2: "",
      city: "New York",
      region: "NY",
      postal_code: "10001",
      country: "US",
      passport_number: "PENDING",
      passport_expiry_date: "",
      visa_status: "PENDING",
      visa_expiry_date: "",
    },
  });
  const passportLocked = passportEntry !== "manual";
  const visaLocked = visaEntry !== "manual";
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
      setPassportEntry("locked");
      setVisaEntry("locked");
      queryClient.invalidateQueries({ queryKey: ["acme-demo", "workers"] });
      setActiveFeature("list");
    },
  });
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
  const openCreateEmployee = () => {
    setEditingWorkerId(null);
    setActiveFeature("profile");
  };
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
              records={(workers.data ?? []).map((worker) => ({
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
        <DocumentUpload
          owners={(workers.data ?? []).map((worker) => ({
            id: worker.id,
            label: `${worker.legal_first_name} ${worker.legal_last_name} (${worker.employee_number})`,
          }))}
          ownerLabel="Employee"
          documentTypes={["PASSPORT", "VISA"]}
          onUpload={(ownerId, documentType, file) =>
            uploadWorkerDocument(ownerId, documentType, file)
          }
          supportsExpiryReview
          allowDraftScan={false}
        />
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
              id: "profile",
              title: "Add employee",
              description: "Add",
            },
            {
              id: "list",
              title: "Current employees",
              description: "Manage",
              meta: workers.data ? `${workers.data.length} employees` : undefined,
            },
            {
              id: "allocate",
              title: "Project allocation",
              description: "Assign",
            },
          ] satisfies FeatureTile[]
        }
        activeId={activeFeature}
        onSelect={(id) => {
          if (id === "profile") openCreateEmployee();
          else {
            setEditingWorkerId(null);
            setActiveFeature(id);
          }
        }}
      />

      <div className="feature-onpage-list">
        {workers.isLoading && <p className="muted">Loading employees…</p>}
        {workers.error && (
          <p className="error" role="alert">
            {(workers.error as Error).message}
          </p>
        )}
        {!workers.isLoading && (
          <FeatureManageableRecords
            label="Current employees"
            addLabel="Add employee"
            onAdd={openCreateEmployee}
            onEdit={openEditEmployee}
            onDelete={setPendingDeleteWorkerId}
            busyId={deleteWorkerMutation.isPending ? pendingDeleteWorkerId : null}
            searchPlaceholder="Search employees"
            records={workers.data?.map((worker) => ({
              id: worker.id,
              title: `${worker.legal_first_name} ${worker.legal_last_name}`,
              meta: [
                { label: "Number", value: worker.employee_number },
                { label: "Status", value: formatFeatureCode(worker.status) },
                { label: "Email", value: worker.work_email },
              ],
            }))}
          />
        )}
      </div>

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
          onSubmit={editForm.handleSubmit((value) => updateMutation.mutate(value))}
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
          <Field label="Phone (E.164)">
            <input {...editForm.register("phone")} placeholder="+12025550100" />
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
        open={activeFeature === "profile"}
        title="Add employee"
        onClose={() => setActiveFeature("list")}
        wide
      >
      <form
        className="onboarding-stack"
        onSubmit={form.handleSubmit((value) => createMutation.mutate(value))}
      >
        <FormSection
          title="Add employee"
        >
          <Field label="Employee number">
            <input {...form.register("employee_number")} data-testid="worker-employee-number" />
          </Field>
          <Field label="Status">
            <select {...form.register("status")}>
              <option value="DRAFT">Draft</option>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </Field>
          <Field label="Legal first name">
            <input {...form.register("legal_first_name")} data-testid="worker-first-name" />
          </Field>
          <Field label="Legal last name">
            <input {...form.register("legal_last_name")} data-testid="worker-last-name" />
          </Field>
          <Field label="Preferred name">
            <input {...form.register("preferred_name")} />
          </Field>
          <Field label="Work email">
            <input {...form.register("work_email")} type="email" data-testid="worker-email" />
          </Field>
          <Field label="Phone (E.164)" error={form.formState.errors.phone?.message}>
            <input {...form.register("phone")} placeholder="+12025550100" />
          </Field>
          <Field label="Technology skills (comma-separated)">
            <input {...form.register("technology_skills_text")} />
          </Field>
          <Field label="University">
            <input {...form.register("university")} />
          </Field>
        </FormSection>

        <details className="enrich-details gft-surface card form-section">
          <summary>More details (address and travel documents)</summary>
          <p className="muted enrich-details-hint">
            Optional for draft. Passport and visa stay locked until a photo fills them — unlock
            manual entry if extraction fails. Defaults are PENDING until enriched.
          </p>
          <div className="photo-scan-row" role="group" aria-label="Travel document photos">
            <TravelDocPhotoScan
              documentType="PASSPORT"
              entryMode={passportEntry}
              getCurrentFieldValue={(key) =>
                isFormFillableKey(key) ? form.getValues(key) : undefined
              }
              onFilled={(fields, coreFilled) => {
                for (const [key, value] of Object.entries(fields)) {
                  if (!isFormFillableKey(key) || !value) continue;
                  form.setValue(key, value, { shouldDirty: true, shouldValidate: true });
                }
                if (coreFilled) setPassportEntry("filled");
              }}
              onFetchFailed={() => {
                if (passportEntry !== "manual") setPassportEntry("locked");
              }}
              onUnlockManual={() => setPassportEntry("manual")}
            />
            <TravelDocPhotoScan
              documentType="VISA"
              entryMode={visaEntry}
              getCurrentFieldValue={(key) =>
                isFormFillableKey(key) ? form.getValues(key) : undefined
              }
              onFilled={(fields, coreFilled) => {
                for (const [key, value] of Object.entries(fields)) {
                  if (!isFormFillableKey(key) || !value) continue;
                  form.setValue(key, value, { shouldDirty: true, shouldValidate: true });
                }
                if (coreFilled) setVisaEntry("filled");
              }}
              onFetchFailed={() => {
                if (visaEntry !== "manual") setVisaEntry("locked");
              }}
              onUnlockManual={() => setVisaEntry("manual")}
            />
          </div>
          <div className="form-grid">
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
            <Field label="Country (ISO-2)">
              <input {...form.register("country")} maxLength={2} />
            </Field>
            <Field
              label={
                passportLocked
                  ? passportEntry === "filled"
                    ? "Passport number (from photo · locked)"
                    : "Passport number (upload photo or PENDING)"
                  : "Passport number (manual)"
              }
            >
              <input
                {...form.register("passport_number")}
                autoComplete="off"
                readOnly={passportLocked}
                className={passportLocked ? "field-locked" : undefined}
                placeholder={passportLocked ? "PENDING until photo or unlock" : undefined}
              />
            </Field>
            <Field
              label={
                passportLocked
                  ? passportEntry === "filled"
                    ? "Passport expiry (from photo · locked)"
                    : "Passport expiry (upload photo)"
                  : "Passport expiry (manual)"
              }
            >
              <input
                {...form.register("passport_expiry_date")}
                type="date"
                readOnly={passportLocked}
                className={passportLocked ? "field-locked" : undefined}
              />
            </Field>
            <Field
              label={
                visaLocked
                  ? visaEntry === "filled"
                    ? "Visa status (from photo · locked)"
                    : "Visa status (upload photo or PENDING)"
                  : "Visa status (manual)"
              }
            >
              <input
                {...form.register("visa_status")}
                readOnly={visaLocked}
                className={visaLocked ? "field-locked" : undefined}
                placeholder={visaLocked ? "PENDING until photo or unlock" : undefined}
              />
            </Field>
            <Field
              label={
                visaLocked
                  ? visaEntry === "filled"
                    ? "Visa expiry (from photo · locked)"
                    : "Visa expiry (upload photo)"
                  : "Visa expiry (manual)"
              }
            >
              <input
                {...form.register("visa_expiry_date")}
                type="date"
                readOnly={visaLocked}
                className={visaLocked ? "field-locked" : undefined}
              />
            </Field>
          </div>
        </details>

        <div className="gft-surface card form-actions">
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
          <button type="submit" disabled={createMutation.isPending} data-testid="worker-submit">
            {createMutation.isPending ? "Saving employee…" : "Save employee profile"}
          </button>
        </div>
      </form>
      </FeatureDialog>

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
              id: "list",
              title: "Current projects",
              description: "Manage",
              meta: projects.data ? `${projects.data.length} projects` : undefined,
            },
            {
              id: "project",
              title: "Add project",
              description: "Add",
            },
            {
              id: "docs",
              title: "Contract documents",
              description: "Upload",
            },
          ] satisfies FeatureTile[]
        }
        activeId={activeFeature}
        onSelect={(id) => {
          if (id === "project") openCreateProject();
          else setActiveFeature(id);
        }}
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
          <Field label="Project manager phone">
            <input {...form.register("manager_phone")} />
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
