import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

import {
  createWorker,
  scanIdentityDocument,
  type IdentityProposedFields,
  type Worker,
} from "./api";
import { useAuth } from "./auth";
import { FeatureDialog } from "./FeatureWorkspace";
import { canReadPrivateDetails } from "./privateDetails";
import { PhoneInput } from "./PhoneInput";
import { isSavedPhone } from "./phone";
import { OpenStoredDocumentButton } from "./StoredDocuments";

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
  country: "Country (ISO-2)",
  passport_number: "Passport number",
  passport_expiry_date: "Passport expiry",
  visa_status: "Visa status",
  visa_expiry_date: "Visa expiry",
};

function isFormFillableKey(key: string): key is (typeof FORM_FILLABLE_KEYS)[number] {
  return (FORM_FILLABLE_KEYS as readonly string[]).includes(key);
}

const phone = z
  .string()
  .refine((value) => !value || isSavedPhone(value), "Use a valid phone number for the selected country")
  .or(z.literal(""));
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
  address_line1: z.string(),
  address_line2: z.string(),
  city: z.string(),
  region: z.string(),
  postal_code: z.string(),
  country: z.string().regex(/^[A-Za-z]{2}$/).or(z.literal("")),
  passport_number: z.string(),
  passport_expiry_date: z.string(),
  visa_status: z.string(),
  visa_expiry_date: z.string(),
});

type WorkerForm = z.infer<typeof workerSchema>;

function missingPrivateFields(value: WorkerForm): string[] {
  const missing: string[] = [];
  if (!value.address_line1.trim() || !value.city.trim() || !value.postal_code.trim() || !value.country.trim()) {
    missing.push("Address");
  }
  if (!value.passport_number.trim()) missing.push("Passport");
  if (!value.visa_status.trim()) missing.push("Visa");
  return missing;
}

const DRAFT_DEFAULTS: WorkerForm = {
  employee_number: "",
  legal_first_name: "",
  legal_last_name: "",
  preferred_name: "",
  work_email: "",
  phone: "",
  technology_skills_text: "General",
  university: "",
  status: "DRAFT",
  address_line1: "",
  address_line2: "",
  city: "",
  region: "",
  postal_code: "",
  country: "",
  passport_number: "",
  passport_expiry_date: "",
  visa_status: "",
  visa_expiry_date: "",
};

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
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="gft-surface card form-section">
      <div className="form-section-heading">
        <h2>{title}</h2>
      </div>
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
  canOpen,
}: {
  documentType: "PASSPORT" | "VISA";
  entryMode: PhotoEntryMode;
  onFilled: (fields: IdentityProposedFields, coreFilled: boolean) => void;
  onFetchFailed: (reason: string) => void;
  onUnlockManual: () => void;
  getCurrentFieldValue: (key: string) => string | undefined;
  canOpen: boolean;
}) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [filledLabels, setFilledLabels] = useState<string[]>([]);
  const [scanDocumentId, setScanDocumentId] = useState<string | null>(null);
  const coreKeys = documentType === "PASSPORT" ? PASSPORT_PHOTO_KEYS : VISA_PHOTO_KEYS;
  const mutation = useMutation({
    mutationFn: (file: File) => scanIdentityDocument(documentType, file),
    onSuccess: (result) => {
      setScanDocumentId(result.document.id);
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
      setScanDocumentId(null);
      onFetchFailed(error.message || "Photo extraction failed.");
    },
  });

  const title = documentType === "PASSPORT" ? "Passport photo" : "Visa photo";
  const hint =
    documentType === "PASSPORT"
      ? "Optional: upload a passport photo to fill number and expiry (names/country when present)."
      : "Optional: upload a visa photo to fill status and expiry.";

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
            setScanDocumentId(null);
            mutation.mutate(file);
            event.target.value = "";
          }}
        />
      </label>
      {fileName && <p className="muted">Selected: {fileName}</p>}
      {scanDocumentId ? (
        <OpenStoredDocumentButton documentId={scanDocumentId} allowed={canOpen} />
      ) : null}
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

export function AddEmployeeDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated?: (worker: Worker) => void;
}) {
  const queryClient = useQueryClient();
  const { session } = useAuth();
  const canOpenPrivate = canReadPrivateDetails(session);
  const [passportEntry, setPassportEntry] = useState<PhotoEntryMode>("locked");
  const [visaEntry, setVisaEntry] = useState<PhotoEntryMode>("locked");
  const [missingNotice, setMissingNotice] = useState<string | null>(null);
  const form = useForm<WorkerForm>({
    resolver: zodResolver(workerSchema),
    defaultValues: DRAFT_DEFAULTS,
  });
  const passportLocked = passportEntry !== "manual";
  const visaLocked = visaEntry !== "manual";

  const resetForm = () => {
    form.reset(DRAFT_DEFAULTS);
    setPassportEntry("locked");
    setVisaEntry("locked");
    setMissingNotice(null);
  };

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
    onSuccess: (worker) => {
      resetForm();
      void queryClient.invalidateQueries({ queryKey: ["acme-demo", "workers"] });
      void queryClient.invalidateQueries({ queryKey: ["employee-360", "workers"] });
      onCreated?.(worker);
      onClose();
    },
  });

  return (
    <FeatureDialog
      open={open}
      title="Add employee"
      onClose={() => {
        if (createMutation.isPending) return;
        createMutation.reset();
        resetForm();
        onClose();
      }}
      wide
    >
      <form
        className="onboarding-stack"
        onSubmit={form.handleSubmit((value) => {
          const missing = missingPrivateFields(value);
          setMissingNotice(
            missing.length ? `Still empty: ${missing.join(", ")}. The record can still be saved.` : null,
          );
          createMutation.mutate(value);
        })}
      >
        <FormSection title="Add employee">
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
          <Field label="Phone" error={form.formState.errors.phone?.message}>
            <Controller
              name="phone"
              control={form.control}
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
            Leave these empty when they are unknown. Passport and visa stay locked until a photo
            fills them — unlock manual entry if extraction fails. Nothing is filled in for you.
          </p>
          <div className="photo-scan-row" role="group" aria-label="Travel document photos">
            <TravelDocPhotoScan
              documentType="PASSPORT"
              canOpen={canOpenPrivate}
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
              canOpen={canOpenPrivate}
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
              <input {...form.register("region")} maxLength={2} />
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
                    : "Passport number (upload photo or leave empty)"
                  : "Passport number (manual)"
              }
            >
              <input
                {...form.register("passport_number")}
                autoComplete="off"
                readOnly={passportLocked}
                className={passportLocked ? "field-locked" : undefined}
                placeholder={passportLocked ? "Empty until photo or unlock" : undefined}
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
                    : "Visa status (upload photo or leave empty)"
                  : "Visa status (manual)"
              }
            >
              <input
                {...form.register("visa_status")}
                readOnly={visaLocked}
                className={visaLocked ? "field-locked" : undefined}
                placeholder={visaLocked ? "Empty until photo or unlock" : undefined}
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
          {missingNotice && (
            <p className="muted" role="status">
              {missingNotice}
            </p>
          )}
          {createMutation.error && (
            <p className="error" role="alert">
              {createMutation.error.message}
            </p>
          )}
          <button type="submit" disabled={createMutation.isPending} data-testid="worker-submit">
            {createMutation.isPending ? "Saving employee…" : "Save employee profile"}
          </button>
        </div>
      </form>
    </FeatureDialog>
  );
}
