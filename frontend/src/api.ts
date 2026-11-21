export type ApplicationStatus = "SUBMITTED" | "APPROVED" | "REJECTED";

export interface CompanyApplication {
  id: string;
  legal_name: string;
  trading_name: string | null;
  admin_name: string;
  admin_email: string;
  jurisdiction: string;
  status: ApplicationStatus;
  decision_reason: string | null;
  tenant_id: string | null;
  created_at: string;
}

export interface Tenant {
  id: string;
  slug: string;
  legal_name: string;
  display_name: string;
  status: "APPROVED" | "ACTIVE" | "SUSPENDED";
  timezone: string;
  locale: string;
  currency: string;
}

const API_ROOT = import.meta.env.VITE_API_ROOT ?? "/api/v1";
const DEV_ADMIN_EMAIL = "admin@platform.local";
export const DEV_TENANT_SLUG = "acme-demo";
export const DEV_TENANT_USER = "owner@acme.local";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_ROOT}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(problem?.detail ?? `Request failed (${response.status})`);
  }
  return response.json() as Promise<T>;
}

export function submitApplication(payload: unknown): Promise<CompanyApplication> {
  return request("/company-applications", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function listApplications(): Promise<CompanyApplication[]> {
  return request("/platform/company-applications", {
    headers: { "X-User-Email": DEV_ADMIN_EMAIL },
  });
}

export function decideApplication(
  applicationId: string,
  decision: "approve" | "reject",
  reason: string,
): Promise<CompanyApplication | Tenant> {
  return request(`/platform/company-applications/${applicationId}/${decision}`, {
    method: "POST",
    headers: {
      "X-User-Email": DEV_ADMIN_EMAIL,
      "Idempotency-Key": crypto.randomUUID(),
    },
    body: JSON.stringify({ reason }),
  });
}

export function activateTenant(tenantId: string): Promise<{ tenant: Tenant; invitation_preview: string }> {
  return request(`/platform/tenants/${tenantId}/activate`, {
    method: "POST",
    headers: {
      "X-User-Email": DEV_ADMIN_EMAIL,
      "Idempotency-Key": crypto.randomUUID(),
    },
  });
}

export interface Client {
  id: string;
  code: string;
  legal_name: string;
  display_name: string;
  status: string;
  industry: string;
  primary_contact_name: string;
}

export interface Implementation {
  id: string;
  client_id: string;
  code: string;
  name: string;
  status: string;
  technology_stack: string[];
}

export interface Vendor {
  id: string;
  client_id: string;
  implementation_id: string;
  code: string;
  legal_name: string;
  status: string;
  technology_products: string[];
}

function tenantRequest<T>(path: string, init?: RequestInit): Promise<T> {
  return request(`/t/${DEV_TENANT_SLUG}${path}`, {
    ...init,
    headers: {
      "X-User-Email": DEV_TENANT_USER,
      ...init?.headers,
    },
  });
}

export const listClients = (): Promise<Client[]> => tenantRequest("/clients");
export const listImplementations = (clientId?: string): Promise<Implementation[]> =>
  tenantRequest(`/implementations${clientId ? `?client_id=${encodeURIComponent(clientId)}` : ""}`);
export const listVendors = (): Promise<Vendor[]> => tenantRequest("/vendors");

export function createClient(payload: unknown): Promise<Client> {
  return tenantRequest("/clients", {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function createImplementation(payload: unknown): Promise<Implementation> {
  return tenantRequest("/implementations", {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function createVendor(payload: unknown): Promise<Vendor> {
  return tenantRequest("/vendors", {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export interface Worker {
  id: string;
  employee_number: string;
  legal_first_name: string;
  legal_last_name: string;
  preferred_name: string | null;
  work_email: string;
  technology_skills: string[];
  university: string | null;
  status: string;
}

export interface Project {
  id: string;
  client_id: string;
  implementation_id: string;
  vendor_id: string;
  code: string;
  name: string;
  status: string;
  start_date: string;
  end_date: string | null;
}

export interface DocumentUploadResult {
  document: {
    id: string;
    document_type: string;
    detected_mime: string;
    byte_size: number;
    checksum_sha256: string;
  };
  extraction: {
    id: string;
    status: string;
    confidence: string;
    requires_manual_review: boolean;
  } | null;
}

export const listWorkers = (): Promise<Worker[]> => tenantRequest("/workers");
export const listProjects = (): Promise<Project[]> => tenantRequest("/projects");

export function createWorker(payload: unknown): Promise<Worker> {
  return tenantRequest("/workers", {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function createProject(payload: unknown): Promise<Project> {
  return tenantRequest("/projects", {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function assignWorker(payload: unknown): Promise<unknown> {
  return tenantRequest("/worker-project-assignments", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

async function uploadDocument(path: string, documentType: string, file: File): Promise<DocumentUploadResult> {
  const data = new FormData();
  data.set("document_type", documentType);
  data.set("file", file);
  const response = await fetch(`${API_ROOT}/t/${DEV_TENANT_SLUG}${path}`, {
    method: "POST",
    headers: { "X-User-Email": DEV_TENANT_USER },
    body: data,
  });
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(problem?.detail ?? `Upload failed (${response.status})`);
  }
  return response.json() as Promise<DocumentUploadResult>;
}

export const uploadWorkerDocument = (workerId: string, documentType: string, file: File) =>
  uploadDocument(`/workers/${workerId}/documents`, documentType, file);

export const uploadProjectDocument = (projectId: string, documentType: string, file: File) =>
  uploadDocument(`/projects/${projectId}/documents`, documentType, file);

export function confirmDocumentExpiry(
  documentId: string,
  expiryDate: string,
  reviewReason: string,
): Promise<unknown> {
  return tenantRequest(`/documents/${documentId}/extraction/confirm`, {
    method: "POST",
    body: JSON.stringify({ expiry_date: expiryDate, review_reason: reviewReason }),
  });
}

export interface DocumentCategory {
  id: string;
  name: string;
  description: string | null;
  allowed_document_types: string[];
  expiry_required: boolean;
  sensitivity: string;
  active: boolean;
}

export interface RetentionPolicy {
  id: string;
  category_id: string | null;
  name: string;
  retention_days: number;
  disposal_action: "ARCHIVE" | "DELETE";
  review_required: boolean;
  active: boolean;
}

export interface RepositoryDocument {
  id: string;
  category_id: string | null;
  retention_policy_id: string | null;
  document_type: string;
  title: string | null;
  description: string | null;
  status: string;
  expiration_date: string | null;
  metadata_json: Record<string, unknown>;
  current_version_id: string | null;
  uploaded_at: string;
}

export interface DocumentVersion {
  id: string;
  version_number: number;
  original_filename: string;
  detected_mime: string;
  byte_size: number;
  checksum_sha256: string;
  uploaded_at: string;
}

export interface ExtractionJob {
  id: string;
  document_id: string;
  provider: string;
  status: string;
  attempts: number;
  last_error: string | null;
  updated_at: string;
}

export interface DisposalJob {
  id: string;
  document_id: string;
  action: string;
  status: string;
  reason: string;
  evidence: string | null;
}

export const listDocumentCategories = (): Promise<DocumentCategory[]> =>
  tenantRequest("/document-categories");
export const listRetentionPolicies = (): Promise<RetentionPolicy[]> =>
  tenantRequest("/retention-policies");
export const listRepositoryDocuments = (query = ""): Promise<RepositoryDocument[]> =>
  tenantRequest(`/documents${query ? `?query=${encodeURIComponent(query)}` : ""}`);
export const listDocumentVersions = (documentId: string): Promise<DocumentVersion[]> =>
  tenantRequest(`/documents/${documentId}/versions`);
export const listExtractionJobs = (documentId: string): Promise<ExtractionJob[]> =>
  tenantRequest(`/documents/${documentId}/extractions`);
export const listDisposalJobs = (): Promise<DisposalJob[]> => tenantRequest("/disposal-jobs");

export function createDocumentCategory(payload: unknown): Promise<DocumentCategory> {
  return tenantRequest("/document-categories", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function createRetentionPolicy(payload: unknown): Promise<RetentionPolicy> {
  return tenantRequest("/retention-policies", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function uploadRepositoryDocument(data: FormData): Promise<RepositoryDocument> {
  const response = await fetch(`${API_ROOT}/t/${DEV_TENANT_SLUG}/documents`, {
    method: "POST",
    headers: { "X-User-Email": DEV_TENANT_USER },
    body: data,
  });
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(problem?.detail ?? `Upload failed (${response.status})`);
  }
  return response.json() as Promise<RepositoryDocument>;
}

export async function replaceRepositoryDocument(documentId: string, file: File): Promise<DocumentVersion> {
  const data = new FormData();
  data.set("file", file);
  const response = await fetch(
    `${API_ROOT}/t/${DEV_TENANT_SLUG}/documents/${documentId}/replace`,
    {
      method: "POST",
      headers: { "X-User-Email": DEV_TENANT_USER },
      body: data,
    },
  );
  if (!response.ok) throw new Error(`Replacement failed (${response.status})`);
  return response.json() as Promise<DocumentVersion>;
}

export async function downloadRepositoryDocument(documentId: string): Promise<void> {
  const response = await fetch(
    `${API_ROOT}/t/${DEV_TENANT_SLUG}/documents/${documentId}/download`,
    { headers: { "X-User-Email": DEV_TENANT_USER } },
  );
  if (!response.ok) throw new Error(`Download failed (${response.status})`);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement("a");
  link.href = url;
  link.download = response.headers.get("content-disposition")?.match(/filename="?([^"]+)/)?.[1] ?? "document";
  link.click();
  URL.revokeObjectURL(url);
}

export const createLegalHold = (documentId: string, reason: string, authority: string) =>
  tenantRequest("/legal-holds", {
    method: "POST",
    body: JSON.stringify({ document_id: documentId, reason, authority }),
  });

export const requestDocumentDisposal = (documentId: string, reason: string): Promise<DisposalJob> =>
  tenantRequest("/disposal-jobs", {
    method: "POST",
    body: JSON.stringify({ document_id: documentId, reason }),
  });

export const retryDocumentExtraction = (documentId: string): Promise<ExtractionJob> =>
  tenantRequest(`/documents/${documentId}/extractions/retry`, { method: "POST" });
