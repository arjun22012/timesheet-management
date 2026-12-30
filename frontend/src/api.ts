import {
  clearAuthSession,
  getAccessToken,
  getSessionEmail,
  getSessionTenantSlug,
  type AppPersona,
} from "./authSession";
import { uploadSizeError } from "./uploadLimits";

export type ApplicationStatus = "SUBMITTED" | "APPROVED" | "REJECTED";
export type TenantLifecycleStatus = "APPROVED" | "ACTIVE" | "SUSPENDED";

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
  tenant_status?: TenantLifecycleStatus | null;
  created_at: string;
  /** The fields below come only with the superadmin's list. */
  registration_number?: string;
  address_line1?: string;
  city?: string;
  region?: string | null;
  postal_code?: string;
  country?: string;
  timezone?: string;
  currency?: string;
  operating_countries?: string[];
  terms_version?: string;
  terms_accepted_at?: string;
  reviewed_at?: string | null;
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
export const DEV_TENANT_SLUG = "";
export const DEV_TENANT_USER = "";

function activeTenantSlug(): string {
  const slug = getSessionTenantSlug("");
  if (!slug) throw new Error("Select an active company workspace first");
  return slug;
}

function activeUserEmail(fallback = ""): string {
  return getSessionEmail(fallback) ?? fallback;
}

function activePlatformEmail(): string {
  return getSessionEmail("") ?? "";
}

function authHeaders(email?: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const token = getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const sessionEmail = email || getSessionEmail();
  if (sessionEmail) headers["X-User-Email"] = sessionEmail;
  return headers;
}

function problemMessage(detail: unknown, status: number): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail[0] && typeof detail[0].msg === "string") {
    return detail[0].msg.replace(/^Value error,\s*/i, "");
  }
  if (detail && typeof detail === "object" && "message" in detail) {
    const message = (detail as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  if (status >= 500) return "Something went wrong on our side. Please try again.";
  return `Request failed (${status})`;
}

export class ApiError extends Error {
  status: number;
  detail: unknown;

  constructor(status: number, detail: unknown) {
    super(problemMessage(detail, status));
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

export type AssignmentDeleteImpactItem = {
  type: string;
  count: number;
  label: string;
};

export type AssignmentDeleteImpact = {
  assignment_id: string;
  dependents: AssignmentDeleteImpactItem[];
  warning: string;
};

export type ProjectDeleteImpact = {
  project_id: string;
  dependents: AssignmentDeleteImpactItem[];
  warning: string;
};

const SESSION_FAILURE =
  /invalid or expired session|authorization bearer session required|unknown user/i;

/** Drop a stale browser session so RequireAuth can send the user back to sign-in. */
export function invalidateSessionIfUnauthorized(status: number, detail: unknown): void {
  if (status !== 401) return;
  const message = problemMessage(detail, status);
  if (!SESSION_FAILURE.test(message)) return;
  clearAuthSession();
}

/** The request got no usable answer. `answered` means the server replied but the reply was cut off. */
export class ConnectionError extends Error {
  answered: boolean;

  constructor(answered = false) {
    super(
      navigator.onLine === false
        ? "You're offline. Check your internet connection and try again."
        : "We couldn't connect. Check your internet connection and try again.",
    );
    this.name = "ConnectionError";
    this.answered = answered;
  }
}

/** Sends no custom headers, so the browser needs no preflight and a sleeping server wakes at once. */
export async function checkHealth(signal?: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(`${API_ROOT}/health`, { cache: "no-store", signal });
    return response.ok;
  } catch {
    return false;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_ROOT}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...authHeaders(),
        ...init?.headers,
      },
    });
  } catch {
    throw new ConnectionError();
  }
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as { detail?: unknown } | null;
    invalidateSessionIfUnauthorized(response.status, problem?.detail);
    throw new ApiError(response.status, problem?.detail);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  const text = await response.text().catch(() => {
    throw new ConnectionError(true);
  });
  if (!text) {
    return undefined as T;
  }
  const trimmed = text.trimStart();
  if (trimmed.startsWith("<!") || trimmed.startsWith("<html")) {
    throw new Error(
      `API returned HTML instead of JSON for ${path}. ` +
        "Check VITE_API_ROOT points at the API (/api/v1), not the Pages host.",
    );
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`API returned non-JSON for ${path} (HTTP ${response.status})`);
  }
}

export type LoginResult = {
  email: string;
  display_name: string;
  persona: AppPersona;
  is_platform_admin: boolean;
  tenant_slug: string | null;
  membership_role: string | null;
  permissions?: string[];
  workforce_type?: string | null;
  memberships: Array<{
    tenant_slug: string;
    tenant_name: string;
    role: string;
    permissions?: string[];
    workforce_type?: string;
  }>;
  access_token: string;
  token_type: string;
  app_name: string;
};

/** @deprecated use LoginResult */
export type DevLoginResult = LoginResult;

export function fetchAuthStatus(): Promise<{
  app_name: string;
  mode: string;
  demo_credentials_available: boolean;
  password_login: boolean;
  super_admin_email: string;
  dev_header_compat: boolean;
}> {
  return request("/auth/status");
}

export function login(payload: {
  email: string;
  password: string;
}): Promise<LoginResult> {
  return request("/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function forgotPassword(email: string): Promise<{ status: string; message: string }> {
  return request("/auth/forgot-password", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export function resetPassword(payload: {
  token: string;
  password: string;
}): Promise<LoginResult> {
  return request("/auth/reset-password", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** @deprecated use login() */
export function devLogin(payload: {
  email: string;
  password: string;
  persona?: AppPersona;
}): Promise<LoginResult> {
  return login({ email: payload.email, password: payload.password });
}

export function submitApplication(payload: unknown): Promise<CompanyApplication> {
  return request("/company-applications", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function listApplications(): Promise<CompanyApplication[]> {
  return request("/platform/company-applications", {
    headers: { "X-User-Email": activePlatformEmail() },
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
      "X-User-Email": activePlatformEmail(),
      "Idempotency-Key": crypto.randomUUID(),
    },
    body: JSON.stringify({ reason }),
  });
}

export type CompanyApplicationClearResult = {
  id: string;
  legal_name: string;
  status: ApplicationStatus;
  cleared_invites: number;
};

export function clearApplication(
  applicationId: string,
): Promise<CompanyApplicationClearResult> {
  return request(`/platform/company-applications/${applicationId}`, {
    method: "DELETE",
    headers: {
      "X-User-Email": activePlatformEmail(),
    },
  });
}

export type TenantActivationResult = {
  tenant: Tenant;
  invitation_preview: string | null;
  invite_url?: string | null;
  email_sent?: boolean;
  email_error?: string | null;
};

export function activateTenant(tenantId: string): Promise<TenantActivationResult> {
  return request(`/platform/tenants/${tenantId}/activate`, {
    method: "POST",
    headers: {
      "X-User-Email": activePlatformEmail(),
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
  website?: string | null;
  tax_identifier?: string | null;
  address_line1?: string;
  address_line2?: string | null;
  city?: string;
  region?: string | null;
  postal_code?: string;
  country?: string;
  primary_contact_name: string;
  primary_contact_title?: string | null;
  primary_contact_email?: string;
  primary_contact_phone?: string | null;
  billing_contact_name?: string | null;
  billing_contact_email?: string | null;
  notes?: string | null;
  version?: number;
}

export interface Implementation {
  id: string;
  /** Null when created as an independent implementation partner. */
  client_id: string | null;
  code: string;
  name: string;
  description?: string;
  status: string;
  technology_stack: string[];
  hosting_model?: string;
  source_control_url?: string | null;
  data_classification?: string;
  planned_start_date?: string | null;
  target_go_live_date?: string | null;
  project_manager_name?: string;
  project_manager_email?: string;
  project_manager_phone?: string | null;
  support_model?: string;
  support_timezone?: string;
  support_hours?: string;
  support_email?: string;
  support_phone?: string | null;
  escalation_contact_name?: string;
  escalation_contact_email?: string;
  escalation_contact_phone?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  region?: string | null;
  postal_code?: string | null;
  country?: string | null;
  primary_contact_name?: string | null;
  primary_contact_title?: string | null;
  primary_contact_email?: string | null;
  primary_contact_phone?: string | null;
  version?: number;
}

export interface Vendor {
  id: string;
  /** Null when created as an independent vendor entity. */
  client_id: string | null;
  /** Null when no implementation is linked on the vendor row. */
  implementation_id: string | null;
  code: string;
  legal_name: string;
  trading_name?: string | null;
  vendor_type?: string;
  status: string;
  website?: string | null;
  address_line1?: string;
  address_line2?: string | null;
  city?: string;
  region?: string | null;
  postal_code?: string;
  country?: string;
  primary_contact_name?: string;
  primary_contact_title?: string | null;
  primary_contact_email?: string;
  primary_contact_phone?: string | null;
  technical_contact_name?: string;
  technical_contact_email?: string;
  technical_contact_phone?: string | null;
  technology_products: string[];
  service_description?: string;
  integration_method?: string;
  data_access_level?: string;
  support_tier?: string;
  support_timezone?: string;
  support_hours?: string;
  support_email?: string;
  support_phone?: string | null;
  support_portal_url?: string | null;
  escalation_contact_name?: string;
  escalation_contact_email?: string;
  escalation_contact_phone?: string | null;
  contract_start_date?: string | null;
  contract_end_date?: string | null;
  notes?: string | null;
  version?: number;
}

function tenantRequest<T>(path: string, init?: RequestInit): Promise<T> {
  return request(`/t/${activeTenantSlug()}${path}`, {
    ...init,
    headers: {
      "X-User-Email": activeUserEmail(),
      ...init?.headers,
    },
  });
}

export const listClients = (): Promise<Client[]> => tenantRequest("/clients");
export const listImplementations = (clientId?: string): Promise<Implementation[]> =>
  tenantRequest(`/implementations${clientId ? `?client_id=${encodeURIComponent(clientId)}` : ""}`);
export const listVendors = (): Promise<Vendor[]> => tenantRequest("/vendors");

export interface ClientWorkerAssociation {
  id: string;
  tenant_id: string;
  client_id: string;
  worker_id: string;
  association_kind: "WORK" | "LEAVE";
  status: "ACTIVE" | "LEFT" | "ON_LEAVE";
  start_date: string;
  end_date: string | null;
  leave_reason: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export type EntityMappingType =
  | "CLIENT"
  | "IMPLEMENTATION"
  | "VENDOR"
  | "WORKER"
  | "PROJECT";

export type EntityMappingTrack =
  | "CLIENT_IMPLEMENTATION"
  | "CLIENT_VENDOR"
  | "CLIENT_WORKER"
  | "PROJECT_LINK";

export interface EntityMapping {
  id: string;
  tenant_id: string;
  source_type: EntityMappingType;
  source_id: string;
  target_type: EntityMappingType;
  target_id: string;
  mapping_track: EntityMappingTrack;
  project_id: string | null;
  notes: string | null;
  created_at: string;
}

export const listClientWorkerAssociations = (filters?: {
  client_id?: string;
  worker_id?: string;
}): Promise<ClientWorkerAssociation[]> => {
  const params = new URLSearchParams();
  if (filters?.client_id) params.set("client_id", filters.client_id);
  if (filters?.worker_id) params.set("worker_id", filters.worker_id);
  const query = params.toString();
  return tenantRequest(`/client-worker-associations${query ? `?${query}` : ""}`);
};

export function createClientWorkerAssociation(
  payload: unknown,
): Promise<ClientWorkerAssociation> {
  return tenantRequest("/client-worker-associations", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateClientWorkerAssociation(
  associationId: string,
  payload: unknown,
): Promise<ClientWorkerAssociation> {
  return tenantRequest(`/client-worker-associations/${associationId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteClientWorkerAssociation(associationId: string): Promise<void> {
  return tenantRequest(`/client-worker-associations/${associationId}`, {
    method: "DELETE",
  });
}

export const listEntityMappings = (filters?: {
  project_id?: string;
  mapping_track?: EntityMappingTrack;
}): Promise<EntityMapping[]> => {
  const params = new URLSearchParams();
  if (filters?.project_id) params.set("project_id", filters.project_id);
  if (filters?.mapping_track) params.set("mapping_track", filters.mapping_track);
  const query = params.toString();
  return tenantRequest(`/entity-mappings${query ? `?${query}` : ""}`);
};

export function createEntityMapping(payload: unknown): Promise<EntityMapping> {
  return tenantRequest("/entity-mappings", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateEntityMapping(mappingId: string, payload: unknown): Promise<EntityMapping> {
  return tenantRequest(`/entity-mappings/${mappingId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteEntityMapping(mappingId: string): Promise<void> {
  return tenantRequest(`/entity-mappings/${mappingId}`, { method: "DELETE" });
}

export const listProjectPartyLinks = (filters?: {
  project_id?: string;
  pair_kind?: PartyPairKind;
}): Promise<ProjectPartyLink[]> => {
  const params = new URLSearchParams();
  if (filters?.project_id) params.set("project_id", filters.project_id);
  if (filters?.pair_kind) params.set("pair_kind", filters.pair_kind);
  const query = params.toString();
  return tenantRequest(`/project-party-links${query ? `?${query}` : ""}`);
};

export function listPartyLinksForProject(projectId: string): Promise<ProjectPartyLink[]> {
  return tenantRequest(`/projects/${projectId}/party-links`);
}

export function createProjectPartyLink(
  projectId: string,
  payload: {
    pair_kind: PartyPairKind;
    a_type: PartyEntityType;
    a_id: string;
    b_type: PartyEntityType;
    b_id: string;
    is_primary?: boolean;
    notes?: string | null;
  },
): Promise<ProjectPartyLink> {
  return tenantRequest(`/projects/${projectId}/party-links`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateProjectPartyLink(
  linkId: string,
  payload: {
    pair_kind: PartyPairKind;
    a_type: PartyEntityType;
    a_id: string;
    b_type: PartyEntityType;
    b_id: string;
    is_primary?: boolean;
    notes?: string | null;
  },
): Promise<ProjectPartyLink> {
  return tenantRequest(`/project-party-links/${linkId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteProjectPartyLink(linkId: string): Promise<void> {
  return tenantRequest(`/project-party-links/${linkId}`, { method: "DELETE" });
}

export function createClient(payload: unknown): Promise<Client> {
  return tenantRequest("/clients", {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function updateClient(clientId: string, payload: unknown): Promise<Client> {
  return tenantRequest(`/clients/${clientId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteClient(clientId: string): Promise<void> {
  return tenantRequest(`/clients/${clientId}`, { method: "DELETE" });
}

export function createImplementation(payload: unknown): Promise<Implementation> {
  return tenantRequest("/implementations", {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function updateImplementation(
  implementationId: string,
  payload: unknown,
): Promise<Implementation> {
  return tenantRequest(`/implementations/${implementationId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteImplementation(implementationId: string): Promise<void> {
  return tenantRequest(`/implementations/${implementationId}`, { method: "DELETE" });
}

export function createVendor(payload: unknown): Promise<Vendor> {
  return tenantRequest("/vendors", {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function updateVendor(vendorId: string, payload: unknown): Promise<Vendor> {
  return tenantRequest(`/vendors/${vendorId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteVendor(vendorId: string): Promise<void> {
  return tenantRequest(`/vendors/${vendorId}`, { method: "DELETE" });
}

export interface Worker {
  id: string;
  employee_number: string;
  legal_first_name: string;
  legal_last_name: string;
  preferred_name: string | null;
  work_email: string;
  phone?: string | null;
  technology_skills: string[];
  university: string | null;
  status: string;
  version?: number;
}

export type PartyPairKind =
  | "CLIENT_VENDOR"
  | "CLIENT_IMPLEMENTATION"
  | "VENDOR_IMPLEMENTATION";

export type PartyEntityType = "CLIENT" | "IMPLEMENTATION" | "VENDOR";

export interface ProjectPartyLink {
  id: string;
  tenant_id: string;
  project_id: string;
  left_type: PartyEntityType;
  left_id: string;
  right_type: PartyEntityType;
  right_id: string;
  pair_kind: PartyPairKind;
  is_primary: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface Project {
  id: string;
  client_id: string | null;
  implementation_id: string | null;
  vendor_id: string | null;
  code: string;
  name: string;
  description?: string;
  technology_stack?: string[];
  status: string;
  start_date: string;
  end_date: string | null;
  location_type?: string;
  location_city?: string | null;
  location_country?: string;
  manager_name?: string;
  manager_email?: string;
  manager_phone?: string | null;
  version?: number;
}

export type IdentityProposedFields = Record<string, string>;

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
    proposed_expiry_date: string | null;
    proposed_fields?: IdentityProposedFields | null;
    requires_manual_review: boolean;
    provider?: string;
  } | null;
}

export interface WorkerPrivateDetails {
  worker_id: string;
  address_line1?: string;
  address_line2?: string | null;
  city?: string;
  region?: string | null;
  postal_code?: string;
  country?: string;
  passport_number: string;
  passport_expiry_date: string | null;
  visa_status: string;
  visa_expiry_date: string | null;
  version: number;
}

export interface ConsultantProfile {
  linked: boolean;
  employee_number?: string | null;
  legal_first_name?: string | null;
  legal_last_name?: string | null;
  preferred_name?: string | null;
  work_email?: string | null;
  phone?: string | null;
  status?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  region?: string | null;
  postal_code?: string | null;
  country?: string | null;
}

export const listWorkers = (): Promise<Worker[]> => tenantRequest("/workers");

export type NotSetUpPerson = {
  membership_id: string;
  display_name: string;
  email: string;
  workforce_type: string;
  employee_number: string;
  legal_first_name: string;
  legal_last_name: string;
  preferred_name: string | null;
  phone: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  region?: string | null;
  postal_code?: string | null;
  country?: string | null;
  address_hidden: boolean;
  missing: string[];
};

export const listNotSetUp = (): Promise<NotSetUpPerson[]> => tenantRequest("/workers/not-set-up");

export const setUpWorker = (membershipId: string, employeeNumber: string): Promise<Worker> =>
  tenantRequest(`/workers/not-set-up/${membershipId}`, {
    method: "POST",
    body: JSON.stringify({ employee_number: employeeNumber }),
  });
export const listProjects = (): Promise<Project[]> => tenantRequest("/projects");

export const getConsultantProfile = (): Promise<ConsultantProfile> =>
  tenantRequest("/me/consultant-profile");

export interface UserProfile {
  linked: boolean;
  membership_id?: string | null;
  user_id: string;
  preferred_name?: string | null;
  legal_first_name?: string | null;
  legal_last_name?: string | null;
  employee_number?: string | null;
  status?: string | null;
  work_email?: string | null;
  phone?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  region?: string | null;
  postal_code?: string | null;
  country?: string | null;
  can_edit: boolean;
  /** The signed-in role can't see this person's home address. */
  address_hidden?: boolean;
}

export type UserProfileUpdate = {
  preferred_name?: string | null;
  legal_first_name?: string | null;
  legal_last_name?: string | null;
  employee_number?: string | null;
  phone?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  region?: string | null;
  postal_code?: string | null;
  country?: string | null;
};

export const getMyUserProfile = (): Promise<UserProfile> => tenantRequest("/me/profile");

export const updateMyUserProfile = (payload: UserProfileUpdate): Promise<UserProfile> =>
  tenantRequest("/me/profile", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });

export const getStaffUserProfile = (membershipId: string): Promise<UserProfile> =>
  tenantRequest(`/staff/${membershipId}/profile`);

export const VAULT_DOCUMENT_TYPES = [
  "Offer letter",
  "Passport",
  "Employment agreement",
  "Visa copy",
  "MSA",
  "PO",
  "I9",
  "NDA",
  "NCA",
  "W9",
  "E-Verify",
  "W4",
  "Photo ID (Driving license / State ID)",
  "Resume",
  "Bank copy (bank details)",
  "Work authorization",
] as const;

export type VaultDocumentType = (typeof VAULT_DOCUMENT_TYPES)[number];

export const VAULT_EXPIRY_TYPES: ReadonlySet<string> = new Set([
  "Passport",
  "Visa copy",
  "MSA",
  "PO",
  "Photo ID (Driving license / State ID)",
  "Work authorization",
]);

export interface VaultDocument {
  id: string;
  membership_id: string;
  document_type: string;
  original_filename: string;
  detected_mime: string;
  byte_size: number;
  expiry_date: string | null;
  uploaded_at: string;
  uploaded_by: string;
  uploaded_by_name: string;
  /** The signed-in role can't open this private identity file. */
  restricted?: boolean;
}

/** `platform` opens an Inhouse or Student vault through the superadmin routes. */
function vaultPath(membershipId?: string | null, platform = false): string {
  if (platform) return `/platform/inhouse-students/${membershipId}/vault-documents`;
  const owner = membershipId ? `/staff/${membershipId}` : "/me";
  return `/t/${activeTenantSlug()}${owner}/vault-documents`;
}

export const listVaultDocuments = async (
  membershipId?: string | null,
  platform = false,
): Promise<VaultDocument[]> => request(vaultPath(membershipId, platform));

export async function uploadVaultDocument(
  membershipId: string | null | undefined,
  payload: { document_type: string; expiry_date?: string; file: File },
  platform = false,
): Promise<VaultDocument> {
  const sizeError = uploadSizeError(payload.file);
  if (sizeError) throw new Error(sizeError);
  const data = new FormData();
  data.set("document_type", payload.document_type);
  if (payload.expiry_date) data.set("expiry_date", payload.expiry_date);
  data.set("file", payload.file);
  const response = await fetch(`${API_ROOT}${vaultPath(membershipId, platform)}`, {
    method: "POST",
    headers: authHeaders(activeUserEmail()),
    body: data,
  });
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as { detail?: unknown } | null;
    invalidateSessionIfUnauthorized(response.status, problem?.detail);
    throw new ApiError(response.status, problem?.detail);
  }
  return response.json() as Promise<VaultDocument>;
}

export async function fetchVaultDocumentBlob(
  membershipId: string | null | undefined,
  documentId: string,
  inline = false,
  platform = false,
): Promise<{ blob: Blob; filename: string; mime: string }> {
  const query = inline ? "?inline=true" : "";
  const response = await fetch(
    `${API_ROOT}${vaultPath(membershipId, platform)}/${documentId}/download${query}`,
    { headers: authHeaders(activeUserEmail()) },
  );
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as { detail?: unknown } | null;
    invalidateSessionIfUnauthorized(response.status, problem?.detail);
    throw new ApiError(response.status, problem?.detail);
  }
  const blob = await response.blob();
  const filename =
    response.headers.get("content-disposition")?.match(/filename="?([^"]+)/)?.[1] ?? "document";
  return { blob, filename, mime: blob.type || "application/octet-stream" };
}

export async function downloadVaultDocument(
  membershipId: string | null | undefined,
  documentId: string,
  platform = false,
  /** The browser can't read the name the API sends from another address. */
  saveAs?: string,
): Promise<void> {
  const { blob, filename } = await fetchVaultDocumentBlob(
    membershipId,
    documentId,
    false,
    platform,
  );
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement("a");
  link.href = url;
  link.download = saveAs ?? filename;
  link.click();
  URL.revokeObjectURL(url);
}

export async function deleteVaultDocument(
  membershipId: string,
  documentId: string,
): Promise<void> {
  await tenantRequest(`/staff/${membershipId}/vault-documents/${documentId}`, {
    method: "DELETE",
  });
}

export const updateStaffUserProfile = (
  membershipId: string,
  payload: UserProfileUpdate,
): Promise<UserProfile> =>
  tenantRequest(`/staff/${membershipId}/profile`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });

export const getWorkerPrivate = (workerId: string): Promise<WorkerPrivateDetails> =>
  tenantRequest(`/workers/${workerId}/private`);

export function createWorker(payload: unknown): Promise<Worker> {
  return tenantRequest("/workers", {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function updateWorker(workerId: string, payload: unknown): Promise<Worker> {
  return tenantRequest(`/workers/${workerId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteWorker(workerId: string): Promise<void> {
  return tenantRequest(`/workers/${workerId}`, { method: "DELETE" });
}

export function createProject(payload: unknown): Promise<Project> {
  return tenantRequest("/projects", {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function updateProject(projectId: string, payload: unknown): Promise<Project> {
  return tenantRequest(`/projects/${projectId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteProject(projectId: string): Promise<void> {
  return tenantRequest(`/projects/${projectId}`, { method: "DELETE" });
}

export function getProjectDeleteImpact(
  projectId: string,
): Promise<ProjectDeleteImpact> {
  return tenantRequest(`/projects/${projectId}/delete-impact`);
}

export function assignWorker(payload: unknown): Promise<WorkerAssignment> {
  return tenantRequest("/worker-project-assignments", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateWorkerAssignment(
  assignmentId: string,
  payload: unknown,
): Promise<WorkerAssignment> {
  return tenantRequest(`/worker-project-assignments/${assignmentId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteWorkerAssignment(assignmentId: string): Promise<void> {
  return tenantRequest(`/worker-project-assignments/${assignmentId}`, {
    method: "DELETE",
  });
}

export function getAssignmentDeleteImpact(
  assignmentId: string,
): Promise<AssignmentDeleteImpact> {
  return tenantRequest(`/worker-project-assignments/${assignmentId}/delete-impact`);
}

async function uploadDocument(path: string, documentType: string, file: File): Promise<DocumentUploadResult> {
  const sizeError = uploadSizeError(file);
  if (sizeError) throw new Error(sizeError);
  const data = new FormData();
  data.set("document_type", documentType);
  data.set("file", file);
  const response = await fetch(`${API_ROOT}/t/${activeTenantSlug()}${path}`, {
    method: "POST",
    headers: authHeaders(activeUserEmail()),
    body: data,
  });
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as { detail?: unknown } | null;
    invalidateSessionIfUnauthorized(response.status, problem?.detail);
    throw new ApiError(response.status, problem?.detail);
  }
  return response.json() as Promise<DocumentUploadResult>;
}

export const uploadWorkerDocument = (workerId: string, documentType: string, file: File) =>
  uploadDocument(`/workers/${workerId}/documents`, documentType, file);

export const uploadProjectDocument = (projectId: string, documentType: string, file: File) =>
  uploadDocument(`/projects/${projectId}/documents`, documentType, file);

export const scanIdentityDocument = (documentType: string, file: File) =>
  uploadDocument(`/identity-scans`, documentType, file);

export function attachIdentityDocument(workerId: string, documentId: string): Promise<unknown> {
  return tenantRequest(`/workers/${workerId}/documents/${documentId}/attach`, {
    method: "POST",
  });
}

export function confirmDocumentExpiry(
  documentId: string,
  expiryDate: string,
  reviewReason: string,
  appliedFields: IdentityProposedFields = {},
): Promise<unknown> {
  return tenantRequest(`/documents/${documentId}/extraction/confirm`, {
    method: "POST",
    body: JSON.stringify({
      expiry_date: expiryDate,
      review_reason: reviewReason,
      applied_fields: appliedFields,
    }),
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
  /** The signed-in role can't open this passport or visa file. */
  restricted?: boolean;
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
export function updateRepositoryDocument(
  documentId: string,
  payload: {
    title?: string | null;
    description?: string | null;
    expiration_date?: string | null;
    category_id?: string | null;
    document_type?: string | null;
  },
): Promise<RepositoryDocument> {
  return tenantRequest(`/documents/${documentId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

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
  const file = data.get("file");
  if (file instanceof File) {
    const sizeError = uploadSizeError(file);
    if (sizeError) throw new Error(sizeError);
  }
  const response = await fetch(`${API_ROOT}/t/${activeTenantSlug()}/documents`, {
    method: "POST",
    headers: authHeaders(activeUserEmail()),
    body: data,
  });
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(problem?.detail ?? `Upload failed (${response.status})`);
  }
  return response.json() as Promise<RepositoryDocument>;
}

export async function replaceRepositoryDocument(documentId: string, file: File): Promise<DocumentVersion> {
  const sizeError = uploadSizeError(file);
  if (sizeError) throw new Error(sizeError);
  const data = new FormData();
  data.set("file", file);
  const response = await fetch(
    `${API_ROOT}/t/${activeTenantSlug()}/documents/${documentId}/replace`,
    {
      method: "POST",
      headers: authHeaders(activeUserEmail()),
      body: data,
    },
  );
  if (!response.ok) throw new Error(`Replacement failed (${response.status})`);
  return response.json() as Promise<DocumentVersion>;
}

export async function downloadRepositoryDocument(documentId: string): Promise<void> {
  const response = await fetch(
    `${API_ROOT}/t/${activeTenantSlug()}/documents/${documentId}/download`,
    { headers: authHeaders(activeUserEmail()) },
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

export function acceptInvitation(
  token: string,
  payload?: { password?: string; display_name?: string },
): Promise<{ status: string }> {
  return request(`/invitations/${encodeURIComponent(token)}/accept`, {
    method: "POST",
    body: JSON.stringify(payload ?? {}),
  });
}

export interface TimesheetPolicy {
  id: string;
  name: string;
  cadence: "WEEKLY" | "BIWEEKLY" | "MONTHLY";
  timezone: string;
  week_start: number;
  increment_minutes: number;
  standard_weekly_minutes: number;
  standard_work_days: number;
  standard_daily_minutes: number;
  maximum_daily_minutes: number;
  maximum_weekly_minutes: number;
  notes_required: boolean;
  project_code_required: boolean;
  submission_deadline_days: number;
  grace_period_days: number;
  reminder_days: number[];
  late_behavior: string;
  approval_route: string;
  allow_withdrawal: boolean;
  active: boolean;
}

export interface TimesheetSetup {
  id: string;
  worker_project_assignment_id: string;
  worker_id: string;
  project_id: string;
  client_id: string;
  implementation_id: string;
  vendor_id: string;
  policy_id: string;
  effective_start: string;
  effective_end: string | null;
  employee_user_id: string | null;
  client_reviewer_user_id: string | null;
  employer_reviewer_user_id: string | null;
  active: boolean;
}

export interface TimesheetEntry {
  id: string;
  work_date: string;
  regular_minutes: number;
  overtime_minutes: number;
  other_minutes: number;
  check_in?: string | null;
  check_out?: string | null;
  break_minutes?: number;
  description: string | null;
  project_code: string | null;
  task_name?: string | null;
}

export interface TimesheetVersion {
  id: string;
  timesheet_id: string;
  version_number: number;
  state: string;
  regular_minutes: number;
  overtime_minutes: number;
  other_minutes: number;
  total_minutes: number;
  policy_snapshot: Record<string, unknown>;
  assignment_snapshot: Record<string, unknown>;
  created_at: string;
  submitted_at: string | null;
}

export interface Timesheet {
  id: string;
  setup_id: string;
  worker_id: string;
  period_start: string;
  period_end: string;
  status: string;
  current_version_id: string;
  etag: number;
  updated_at: string;
  employee_name?: string | null;
  employee_number?: string | null;
  department?: string | null;
  total_minutes?: number | null;
  client_name?: string | null;
  project_name?: string | null;
}

export interface GenerateSkipReason {
  code: string;
  message: string;
  worker_id?: string | null;
  employee_number?: string | null;
  employee_name?: string | null;
  setup_id?: string | null;
  setup_effective_start?: string | null;
  setup_effective_end?: string | null;
  assignment_id?: string | null;
  assignment_start?: string | null;
  assignment_end?: string | null;
  project_name?: string | null;
}

export interface GenerateTimesheetsResult {
  period_start: string;
  period_end: string;
  created_count: number;
  existing_count: number;
  eligible_employees: number;
  timesheet_ids: string[];
  skip_reasons?: GenerateSkipReason[];
}

export interface FillProjectOption {
  id: string;
  code: string;
  name: string;
  status: string;
}

export interface TimesheetDetail extends Timesheet {
  version: TimesheetVersion;
  entries: TimesheetEntry[];
  fill_projects?: FillProjectOption[];
  default_project_code?: string | null;
}

export interface TimesheetDashboard {
  active_setups: TimesheetSetup[];
  pending_timesheets: Timesheet[];
  review_queue: Timesheet[];
}

export interface WorkerAssignment {
  id: string;
  worker_id: string;
  project_id: string;
  client_id: string;
  implementation_id: string;
  vendor_id: string;
  role_title: string;
  start_date: string;
  end_date: string | null;
}

function timesheetRequest<T>(path: string, userEmail: string, init?: RequestInit): Promise<T> {
  return request(`/t/${activeTenantSlug()}${path}`, {
    ...init,
    headers: {
      "X-User-Email": userEmail,
      ...init?.headers,
    },
  });
}

export const listTimesheetPolicies = (userEmail: string): Promise<TimesheetPolicy[]> =>
  timesheetRequest("/timesheet-policies", userEmail);
export const listTimesheetSetups = (userEmail: string): Promise<TimesheetSetup[]> =>
  timesheetRequest("/timesheet-setups", userEmail);
export const listTimesheetAssignments = (userEmail: string): Promise<WorkerAssignment[]> =>
  timesheetRequest("/timesheet-assignments", userEmail);
export const listTimesheets = (
  userEmail: string,
  filters?: {
    status_filter?: string;
    worker_id?: string;
    period_start?: string;
    period_end?: string;
  },
): Promise<Timesheet[]> => {
  const params = new URLSearchParams();
  if (filters?.status_filter) params.set("status_filter", filters.status_filter);
  if (filters?.worker_id) params.set("worker_id", filters.worker_id);
  if (filters?.period_start) params.set("period_start", filters.period_start);
  if (filters?.period_end) params.set("period_end", filters.period_end);
  const query = params.toString();
  return timesheetRequest(`/timesheets${query ? `?${query}` : ""}`, userEmail);
};
export const getTimesheet = (id: string, userEmail: string): Promise<TimesheetDetail> =>
  timesheetRequest(`/timesheets/${id}`, userEmail);
export const getTimesheetDashboard = (userEmail: string): Promise<TimesheetDashboard> =>
  timesheetRequest("/timesheet-dashboard", userEmail);
export const listTimesheetVersions = (id: string, userEmail: string): Promise<TimesheetVersion[]> =>
  timesheetRequest(`/timesheets/${id}/versions`, userEmail);
export const listTimesheetReviews = (id: string, userEmail: string): Promise<unknown[]> =>
  timesheetRequest(`/timesheets/${id}/reviews`, userEmail);
export const listTimesheetNotifications = (userEmail: string): Promise<unknown[]> =>
  timesheetRequest("/timesheet-notifications", userEmail);

export const createTimesheetPolicy = (payload: unknown, userEmail: string): Promise<TimesheetPolicy> =>
  timesheetRequest("/timesheet-policies", userEmail, {
    method: "POST",
    body: JSON.stringify(payload),
  });

export const updateTimesheetPolicy = (
  policyId: string,
  payload: unknown,
  userEmail: string,
): Promise<TimesheetPolicy> =>
  timesheetRequest(`/timesheet-policies/${policyId}`, userEmail, {
    method: "PUT",
    body: JSON.stringify(payload),
  });

export const deleteTimesheetPolicy = (policyId: string, userEmail: string): Promise<void> =>
  timesheetRequest(`/timesheet-policies/${policyId}`, userEmail, {
    method: "DELETE",
  });

export const createTimesheetSetup = (payload: unknown, userEmail: string): Promise<TimesheetSetup> =>
  timesheetRequest("/timesheet-setups", userEmail, {
    method: "POST",
    body: JSON.stringify(payload),
  });

export const inviteTimesheetWorker = (
  setupId: string,
  displayName: string,
  userEmail: string,
): Promise<{
  status: string;
  email: string;
  invitation_preview: string | null;
  invite_url?: string | null;
  email_sent?: boolean;
  email_error?: string | null;
}> =>
  timesheetRequest(`/timesheet-setups/${setupId}/invite`, userEmail, {
    method: "POST",
    body: JSON.stringify({ display_name: displayName }),
  });

export const ensureTimesheetPeriod = (
  setupId: string,
  anchorDate: string,
  userEmail: string,
): Promise<TimesheetDetail> =>
  timesheetRequest("/timesheets/periods", userEmail, {
    method: "POST",
    body: JSON.stringify({ setup_id: setupId, anchor_date: anchorDate }),
  });

export type GenerateTimesheetMode = "WEEKLY" | "BIWEEKLY" | "MONTH" | "CUSTOM";

export const generateTimesheets = (
  payload: {
    mode: GenerateTimesheetMode;
    year?: number;
    month?: number;
    start_date?: string;
    end_date?: string;
    week_start?: number;
    worker_ids?: string[];
    all_employees: boolean;
  },
  userEmail: string,
): Promise<GenerateTimesheetsResult> =>
  timesheetRequest("/timesheets/generate", userEmail, {
    method: "POST",
    body: JSON.stringify(payload),
  });

export const saveTimesheetEntries = (
  sheet: TimesheetDetail,
  entries: Omit<TimesheetEntry, "id">[],
  userEmail: string,
): Promise<TimesheetDetail> =>
  timesheetRequest(`/timesheets/${sheet.id}/entries`, userEmail, {
    method: "PUT",
    headers: { "If-Match": `"${sheet.etag}"` },
    body: JSON.stringify({ entries }),
  });

export const submitTimesheet = (sheet: TimesheetDetail, userEmail: string): Promise<TimesheetDetail> =>
  timesheetRequest(`/timesheets/${sheet.id}/submit`, userEmail, {
    method: "POST",
    headers: { "If-Match": `"${sheet.etag}"` },
  });

export const reviewTimesheet = (
  sheet: TimesheetDetail,
  decision: "APPROVE" | "REJECT" | "REQUEST_REVISION",
  comment: string,
  userEmail: string,
): Promise<TimesheetDetail> =>
  timesheetRequest(`/timesheets/${sheet.id}/versions/${sheet.version.id}/review`, userEmail, {
    method: "POST",
    headers: { "If-Match": `"${sheet.etag}"` },
    body: JSON.stringify({ decision, comment }),
  });

export const adminTimesheetDecision = (
  sheet: TimesheetDetail,
  decision: "APPROVE" | "REJECT" | "REQUEST_REVISION",
  comment: string,
  userEmail: string,
): Promise<TimesheetDetail> =>
  timesheetRequest(`/timesheets/${sheet.id}/admin-decision`, userEmail, {
    method: "POST",
    headers: { "If-Match": `"${sheet.etag}"` },
    body: JSON.stringify({ decision, comment }),
  });

export const withdrawTimesheet = (sheet: TimesheetDetail, userEmail: string): Promise<TimesheetDetail> =>
  timesheetRequest(`/timesheets/${sheet.id}/withdraw`, userEmail, {
    method: "POST",
    headers: { "If-Match": `"${sheet.etag}"` },
  });

export const correctTimesheet = (sheet: TimesheetDetail, userEmail: string): Promise<TimesheetDetail> =>
  timesheetRequest(`/timesheets/${sheet.id}/corrections`, userEmail, {
    method: "POST",
    headers: { "If-Match": `"${sheet.etag}"` },
  });

export interface TimesheetSupportingDocument {
  id: string;
  filename: string;
  detected_mime: string;
  byte_size: number;
  checksum_sha256: string;
  version_number?: number;
}

export function listTimesheetDocuments(
  sheetId: string,
  userEmail: string,
): Promise<TimesheetSupportingDocument[]> {
  return timesheetRequest(`/timesheets/${sheetId}/supporting-documents`, userEmail);
}

export async function uploadTimesheetDocument(
  sheetId: string,
  file: File,
  userEmail: string,
): Promise<TimesheetSupportingDocument> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith(".pdf") && file.type !== "application/pdf") {
    throw new Error("Only PDF files are accepted for timesheet attachments");
  }
  const sizeError = uploadSizeError(file);
  if (sizeError) throw new Error(sizeError);
  const data = new FormData();
  data.set("file", file);
  const response = await fetch(
    `${API_ROOT}/t/${activeTenantSlug()}/timesheets/${sheetId}/supporting-documents`,
    { method: "POST", headers: authHeaders(userEmail), body: data },
  );
  if (!response.ok) {
    let detail = `Supporting document upload failed (${response.status})`;
    try {
      const body = (await response.json()) as { detail?: string };
      if (typeof body.detail === "string" && body.detail.trim()) detail = body.detail;
    } catch {
      // keep status fallback
    }
    throw new Error(detail);
  }
  return response.json() as Promise<TimesheetSupportingDocument>;
}

export async function replaceTimesheetDocument(
  sheetId: string,
  documentId: string,
  file: File,
  userEmail: string,
): Promise<TimesheetSupportingDocument> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith(".pdf") && file.type !== "application/pdf") {
    throw new Error("Only PDF files are accepted for timesheet attachments");
  }
  const sizeError = uploadSizeError(file);
  if (sizeError) throw new Error(sizeError);
  const data = new FormData();
  data.set("file", file);
  const response = await fetch(
    `${API_ROOT}/t/${activeTenantSlug()}/timesheets/${sheetId}/supporting-documents/${documentId}/replace`,
    { method: "POST", headers: authHeaders(userEmail), body: data },
  );
  if (!response.ok) {
    let detail = `Supporting document replace failed (${response.status})`;
    try {
      const body = (await response.json()) as { detail?: string };
      if (typeof body.detail === "string" && body.detail.trim()) detail = body.detail;
    } catch {
      // keep status fallback
    }
    throw new Error(detail);
  }
  return response.json() as Promise<TimesheetSupportingDocument>;
}

export const runTimesheetReminders = (userEmail: string): Promise<unknown[]> =>
  timesheetRequest("/timesheet-reminders/run", userEmail, { method: "POST" });

export interface LegalEntity {
  id: string;
  code: string;
  registered_name: string;
  registration_number: string;
  jurisdiction: string;
  tax_identifier: string;
  address_line1: string;
  city: string;
  postal_code: string;
  country: string;
  base_currency: string;
  status: string;
}

export interface EligibleInvoiceSource {
  version_id: string;
  timesheet_id: string;
  version_number: number;
  project_id: string;
  client_id: string;
  worker_id: string;
  period_start: string;
  period_end: string;
  total_minutes: number;
}

export interface InvoiceLine {
  id: string;
  description: string;
  rate_type: string;
  quantity_minutes: number;
  unit_rate_minor: number;
  net_minor: number;
  tax_minor: number;
  gross_minor: number;
}

export interface Invoice {
  id: string;
  legal_entity_id: string;
  client_id: string;
  project_id: string;
  currency: string;
  status: string;
  invoice_number: string | null;
  issue_date: string | null;
  due_date: string | null;
  recipient_email: string;
  purchase_order_reference: string | null;
  subtotal_minor: number;
  tax_minor: number;
  adjustment_minor: number;
  total_minor: number;
  snapshot: Record<string, unknown>;
  etag: number;
  created_at: string;
}

export interface InvoiceDetail extends Invoice {
  lines: InvoiceLine[];
  allocated_minor: number;
  credited_minor: number;
  outstanding_minor: number;
}

export interface Payment {
  id: string;
  client_id: string;
  received_date: string;
  currency: string;
  amount_minor: number;
  method: string;
  external_reference: string;
  status: string;
}

function accountsRequest<T>(path: string, userEmail: string, init?: RequestInit): Promise<T> {
  return request(`/t/${activeTenantSlug()}${path}`, {
    ...init,
    headers: { "X-User-Email": userEmail, ...init?.headers },
  });
}

export const listLegalEntities = (email: string): Promise<LegalEntity[]> =>
  accountsRequest("/legal-entities", email);
export const listEligibleInvoiceSources = (email: string): Promise<EligibleInvoiceSource[]> =>
  accountsRequest("/invoice-sources/eligible", email);
export const listInvoices = (email: string): Promise<Invoice[]> =>
  accountsRequest("/invoices", email);
export const getInvoice = (id: string, email: string): Promise<InvoiceDetail> =>
  accountsRequest(`/invoices/${id}`, email);
export const listPayments = (email: string): Promise<Payment[]> =>
  accountsRequest("/payments", email);
export const getPaymentHistory = (email: string): Promise<unknown[]> =>
  accountsRequest("/payments/history", email);
export const getOutstandingBalances = (email: string): Promise<unknown[]> =>
  accountsRequest("/accounts/outstanding", email);

export const createLegalEntity = (payload: unknown, email: string): Promise<LegalEntity> =>
  accountsRequest("/legal-entities", email, { method: "POST", body: JSON.stringify(payload) });
export const createBillingTerms = (payload: unknown, email: string): Promise<unknown> =>
  accountsRequest("/billing-terms", email, { method: "POST", body: JSON.stringify(payload) });
export const createBillingRate = (payload: unknown, email: string): Promise<unknown> =>
  accountsRequest("/billing-rates", email, { method: "POST", body: JSON.stringify(payload) });
export const createInvoiceSettings = (payload: unknown, email: string): Promise<unknown> =>
  accountsRequest("/invoice-settings", email, { method: "POST", body: JSON.stringify(payload) });
export const createInvoiceDraft = (payload: unknown, email: string): Promise<InvoiceDetail> =>
  accountsRequest("/invoices/drafts", email, { method: "POST", body: JSON.stringify(payload) });

export const submitInvoiceReview = (invoice: InvoiceDetail, email: string): Promise<InvoiceDetail> =>
  accountsRequest(`/invoices/${invoice.id}/submit-review`, email, {
    method: "POST",
    headers: { "If-Match": `"${invoice.etag}"` },
  });
export const reviewInvoice = (
  invoice: InvoiceDetail,
  decision: "APPROVE" | "REJECT",
  comment: string,
  email: string,
): Promise<InvoiceDetail> =>
  accountsRequest(`/invoices/${invoice.id}/review`, email, {
    method: "POST",
    headers: { "If-Match": `"${invoice.etag}"` },
    body: JSON.stringify({ decision, comment }),
  });
export const issueInvoice = (invoice: InvoiceDetail, email: string): Promise<InvoiceDetail> =>
  accountsRequest(`/invoices/${invoice.id}/issue`, email, {
    method: "POST",
    headers: { "If-Match": `"${invoice.etag}"` },
  });
export const sendInvoice = (invoiceId: string, email: string): Promise<InvoiceDetail> =>
  accountsRequest(`/invoices/${invoiceId}/send`, email, { method: "POST" });
export const createCreditNote = (
  invoiceId: string,
  payload: unknown,
  email: string,
): Promise<unknown> =>
  accountsRequest(`/invoices/${invoiceId}/credit-notes`, email, {
    method: "POST",
    body: JSON.stringify(payload),
  });
export const createPayment = (payload: unknown, email: string): Promise<Payment> =>
  accountsRequest("/payments", email, { method: "POST", body: JSON.stringify(payload) });
export const allocatePayment = (
  paymentId: string,
  allocations: unknown[],
  email: string,
): Promise<unknown> =>
  accountsRequest(`/payments/${paymentId}/allocations`, email, {
    method: "POST",
    body: JSON.stringify({ allocations }),
  });
export const reversePayment = (paymentId: string, reason: string, email: string): Promise<unknown> =>
  accountsRequest(`/payments/${paymentId}/reverse`, email, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });

export async function downloadInvoiceArtifact(invoiceId: string, email: string): Promise<void> {
  const response = await fetch(
    `${API_ROOT}/t/${activeTenantSlug()}/invoices/${invoiceId}/artifact`,
    { headers: { "X-User-Email": email } },
  );
  if (!response.ok) throw new Error(`Invoice download failed (${response.status})`);
  const url = URL.createObjectURL(await response.blob());
  const link = window.document.createElement("a");
  link.href = url;
  link.download = "invoice.pdf";
  link.click();
  URL.revokeObjectURL(url);
}

export type InboxNotification = {
  id: string;
  event_type: string;
  title: string;
  body: string;
  resource_type: string | null;
  resource_id: string | null;
  link_path: string | null;
  channel: string;
  status: string;
  created_at: string;
  read_at: string | null;
};

export type NotificationPreference = {
  event_type: string;
  email_enabled: boolean;
  in_app_enabled: boolean;
};

function notificationsRequest<T>(path: string, userEmail: string, init?: RequestInit): Promise<T> {
  return request(`/t/${activeTenantSlug()}${path}`, {
    ...init,
    headers: { "X-User-Email": userEmail, ...init?.headers },
  });
}

export const listInboxNotifications = (
  email: string,
  statusFilter?: "UNREAD" | "READ",
): Promise<InboxNotification[]> =>
  notificationsRequest(
    `/notifications${statusFilter ? `?status=${statusFilter}` : ""}`,
    email,
  );

export const getUnreadNotificationCount = (email: string): Promise<{ unread: number }> =>
  notificationsRequest("/notifications/unread-count", email);

export const markNotificationRead = (id: string, email: string): Promise<InboxNotification> =>
  notificationsRequest(`/notifications/${id}/read`, email, { method: "POST" });

export const markAllNotificationsRead = (email: string): Promise<{ unread: number }> =>
  notificationsRequest("/notifications/read-all", email, { method: "POST" });

export const getNotificationPreferences = (email: string): Promise<NotificationPreference[]> =>
  notificationsRequest("/notification-preferences", email);

export const updateNotificationPreferences = (
  preferences: NotificationPreference[],
  email: string,
): Promise<NotificationPreference[]> =>
  notificationsRequest("/notification-preferences", email, {
    method: "PUT",
    body: JSON.stringify({ preferences }),
  });

export type AuditEvent = {
  id: string;
  action: string;
  resource_type: string;
  resource_id: string;
  outcome: string;
  reason: string | null;
  actor_id: string | null;
  actor_email: string | null;
  created_at: string;
};

export function listAuditEvents(
  email: string,
  filters?: { action?: string; resourceType?: string; limit?: number },
): Promise<AuditEvent[]> {
  const params = new URLSearchParams();
  if (filters?.action) params.set("action", filters.action);
  if (filters?.resourceType) params.set("resource_type", filters.resourceType);
  if (filters?.limit) params.set("limit", String(filters.limit));
  const suffix = params.toString() ? `?${params}` : "";
  return request(`/t/${activeTenantSlug()}/audit-events${suffix}`, {
    headers: { "X-User-Email": email },
  });
}

export async function downloadAuditExport(
  email: string,
  filters?: { action?: string; resourceType?: string; limit?: number },
): Promise<void> {
  const params = new URLSearchParams();
  if (filters?.action) params.set("action", filters.action);
  if (filters?.resourceType) params.set("resource_type", filters.resourceType);
  if (filters?.limit) params.set("limit", String(filters.limit));
  const suffix = params.toString() ? `?${params}` : "";
  const response = await fetch(
    `${API_ROOT}/t/${activeTenantSlug()}/exports/audit-events.csv${suffix}`,
    { headers: { "X-User-Email": email } },
  );
  if (!response.ok) {
    throw new Error(`Audit export failed (${response.status})`);
  }
  const url = URL.createObjectURL(await response.blob());
  const link = window.document.createElement("a");
  link.href = url;
  link.download = "audit-events.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export type MembershipTenant = {
  tenant_id: string;
  tenant_slug: string;
  tenant_name: string;
  role: string;
  status: string;
  permissions?: string[];
  workforce_type?: string;
};

export type AgingBucket = {
  label: string;
  count: number;
  outstanding_minor: number;
};

export type WorkspaceDashboard = {
  tenant_slug: string;
  tenant_name: string;
  role: string;
  unread_notifications: number;
  pending_timesheets: number;
  review_queue: number;
  active_timesheet_setups: number;
  documents_expiring_30: number;
  documents_expiring_90: number;
  invoice_aging: AgingBucket[];
  quick_links: Array<{ to: string; label: string }>;
};

export type InvoiceAgingReport = {
  as_of: string;
  currency: string;
  buckets: AgingBucket[];
  total_outstanding_minor: number;
};

export type StaffMember = {
  membership_id: string;
  email: string;
  display_name: string;
  role: string;
  role_code: string;
  role_label: string;
  status: string;
  invited_at: string;
  accepted_at: string | null;
  permissions?: string[];
  workforce_type?: string;
};

export type StaffInviteResult = {
  membership_id: string;
  email: string;
  role: string;
  role_code: string;
  role_label: string;
  status: string;
  workforce_type?: string;
  invitation_preview: string | null;
  invite_url?: string | null;
  email_sent?: boolean;
  email_error?: string | null;
  link_by_email_only?: boolean;
};

export type TenantRole = {
  id: string;
  code: string;
  display_name: string;
  description: string | null;
  permissions: string[];
  is_system: boolean;
  is_elevated: boolean;
  is_active: boolean;
  assignment_count: number;
  created_at: string;
  updated_at: string;
};

export type PermissionCatalogItem = {
  code: string;
  category: string;
  label: string;
};

export function listPermissionCatalog(email: string): Promise<PermissionCatalogItem[]> {
  return request(`/t/${activeTenantSlug()}/roles/catalog`, {
    headers: { "X-User-Email": email },
  });
}

export function listTenantRoles(email: string): Promise<TenantRole[]> {
  return request(`/t/${activeTenantSlug()}/roles`, {
    headers: { "X-User-Email": email },
  });
}

export function createTenantRole(
  email: string,
  payload: {
    code: string;
    display_name: string;
    description?: string;
    permissions: string[];
  },
): Promise<TenantRole> {
  return request(`/t/${activeTenantSlug()}/roles`, {
    method: "POST",
    headers: { "X-User-Email": email },
    body: JSON.stringify(payload),
  });
}

export function updateTenantRole(
  email: string,
  roleId: string,
  payload: {
    display_name?: string;
    description?: string;
    permissions?: string[];
    is_active?: boolean;
  },
): Promise<TenantRole> {
  return request(`/t/${activeTenantSlug()}/roles/${roleId}`, {
    method: "PATCH",
    headers: { "X-User-Email": email },
    body: JSON.stringify(payload),
  });
}

export function deleteTenantRole(email: string, roleId: string): Promise<void> {
  return request(`/t/${activeTenantSlug()}/roles/${roleId}`, {
    method: "DELETE",
    headers: { "X-User-Email": email },
  });
}

export function listStaff(email: string): Promise<StaffMember[]> {
  return request(`/t/${activeTenantSlug()}/staff`, {
    headers: { "X-User-Email": email },
  });
}

export function inviteStaff(
  email: string,
  payload: {
    email: string;
    display_name: string;
    role: string;
    password?: string;
    workforce_type?: string;
  },
): Promise<StaffInviteResult> {
  return request(`/t/${activeTenantSlug()}/staff/invitations`, {
    method: "POST",
    headers: { "X-User-Email": email },
    body: JSON.stringify(payload),
  });
}

export function resendStaffInvite(
  email: string,
  membershipId: string,
): Promise<StaffInviteResult> {
  return request(`/t/${activeTenantSlug()}/staff/${membershipId}/resend`, {
    method: "POST",
    headers: { "X-User-Email": email },
  });
}

export function updateStaffMember(
  email: string,
  membershipId: string,
  payload: {
    display_name?: string;
    role?: string;
    status?: string;
    password?: string;
  },
): Promise<StaffMember> {
  return request(`/t/${activeTenantSlug()}/staff/${membershipId}`, {
    method: "PATCH",
    headers: { "X-User-Email": email },
    body: JSON.stringify(payload),
  });
}

export type PlatformTenant = {
  id: string;
  slug: string;
  legal_name: string;
  display_name: string;
  ein: string | null;
  status: string;
};

export type PlatformCredential = {
  membership_id: string;
  tenant_id: string;
  tenant_slug: string;
  tenant_name: string;
  user_id: string;
  email: string;
  display_name: string;
  role: string;
  status: string;
  has_password: boolean;
  invited_at: string;
  accepted_at: string | null;
  /** End of the newest unused link of an INVITED person; null when there is no link to use. */
  invitation_expires_at?: string | null;
  workforce_type?: string;
  role_label?: string;
  permissions?: string[];
};

export type PlatformActivity = {
  id: string;
  action: string;
  subject: string | null;
  company: string | null;
  actor: string | null;
  created_at: string;
};

export function listPlatformActivity(): Promise<PlatformActivity[]> {
  return request("/platform/activity");
}

export type PlatformCredentialWriteResult = {
  membership_id: string;
  email: string;
  role: string;
  status: string;
  invite_url?: string | null;
  email_sent?: boolean | null;
  email_error?: string | null;
};

export function listPlatformTenants(): Promise<PlatformTenant[]> {
  return request("/platform/tenants");
}

export type PlatformTenantCreateResult = {
  tenant: PlatformTenant;
  credential: PlatformCredentialWriteResult | null;
};

export function createPlatformTenant(payload: {
  legal_name: string;
  display_name: string;
  ein: string;
  slug?: string;
  timezone?: string;
  locale?: string;
  currency?: string;
  admin_email?: string;
  admin_display_name: string;
  admin_password?: string;
  send_invite?: boolean;
}): Promise<PlatformTenantCreateResult> {
  return request("/platform/tenants", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updatePlatformTenant(
  tenantId: string,
  payload: {
    legal_name?: string;
    display_name?: string;
    ein?: string;
  },
): Promise<PlatformTenant> {
  return request(`/platform/tenants/${tenantId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function listPlatformCredentials(): Promise<PlatformCredential[]> {
  return request("/platform/credentials");
}

export function createPlatformCredential(payload: {
  tenant_slug: string;
  email: string;
  display_name: string;
  role: string;
  password?: string;
  send_invite?: boolean;
}): Promise<PlatformCredentialWriteResult> {
  return request("/platform/credentials", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updatePlatformCredential(
  membershipId: string,
  payload: {
    display_name?: string;
    email?: string;
    role?: string;
    status?: string;
    password?: string;
  },
): Promise<PlatformCredentialWriteResult> {
  return request(`/platform/credentials/${membershipId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deletePlatformCredential(
  membershipId: string,
): Promise<PlatformCredentialWriteResult> {
  return request(`/platform/credentials/${membershipId}`, {
    method: "DELETE",
  });
}

export function resendPlatformCredentialInvite(
  membershipId: string,
): Promise<PlatformCredentialWriteResult> {
  return request(`/platform/credentials/${membershipId}/resend`, {
    method: "POST",
  });
}

export function listMemberships(email: string): Promise<MembershipTenant[]> {
  return request("/auth/memberships", {
    headers: { "X-User-Email": email },
  });
}

export function fetchWorkspaceDashboard(email: string): Promise<WorkspaceDashboard> {
  return request(`/t/${activeTenantSlug()}/dashboard`, {
    headers: { "X-User-Email": email },
  });
}

export function fetchInvoiceAging(email: string): Promise<InvoiceAgingReport> {
  return request(`/t/${activeTenantSlug()}/accounts/aging`, {
    headers: { "X-User-Email": email },
  });
}

export type ExcelTimesheetContext = {
  workforce_type: string;
  uses_excel: boolean;
  period_start: string;
  period_end: string;
  period_source: string;
  template_ready: boolean;
};

export type ExcelTimesheetRow = {
  date: string;
  hours: number | null;
  notes: string | null;
};

export type ExcelTimesheet = {
  id: string;
  membership_id: string;
  period_start: string;
  period_end: string;
  original_filename: string;
  uploaded_at: string;
  scanned_rows: ExcelTimesheetRow[];
};

export type PlatformExcelTemplate = {
  id: string;
  original_filename: string;
  uploaded_at: string;
  byte_size: number;
};

export type InhouseStudent = {
  membership_id: string;
  tenant_slug: string;
  tenant_name: string;
  email: string;
  display_name: string;
  workforce_type: string;
  status: string;
  /** Sent to the superadmin only. */
  profile?: UserProfile;
  timesheets: ExcelTimesheet[];
};

export const getExcelTimesheetContext = (): Promise<ExcelTimesheetContext> =>
  tenantRequest("/excel-timesheets/context");

export const listMyExcelTimesheets = (): Promise<ExcelTimesheet[]> =>
  tenantRequest("/excel-timesheets");

export async function downloadExcelTemplate(): Promise<void> {
  const response = await fetch(`${API_ROOT}/t/${activeTenantSlug()}/excel-timesheets/template`, {
    headers: authHeaders(activeUserEmail()),
  });
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as { detail?: unknown } | null;
    invalidateSessionIfUnauthorized(response.status, problem?.detail);
    throw new ApiError(response.status, problem?.detail);
  }
  const blob = await response.blob();
  const filename =
    response.headers.get("content-disposition")?.match(/filename="?([^"]+)/)?.[1] ??
    "timesheet-template.xlsx";
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export async function uploadExcelTimesheet(file: File): Promise<ExcelTimesheet> {
  const sizeError = uploadSizeError(file);
  if (sizeError) throw new Error(sizeError);
  const data = new FormData();
  data.set("file", file);
  const response = await fetch(`${API_ROOT}/t/${activeTenantSlug()}/excel-timesheets`, {
    method: "POST",
    headers: authHeaders(activeUserEmail()),
    body: data,
  });
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as { detail?: unknown } | null;
    invalidateSessionIfUnauthorized(response.status, problem?.detail);
    throw new ApiError(response.status, problem?.detail);
  }
  return (await response.json()) as ExcelTimesheet;
}

export const getPlatformExcelTemplate = (): Promise<PlatformExcelTemplate | null> =>
  request("/platform/excel-template");

export async function uploadPlatformExcelTemplate(file: File): Promise<PlatformExcelTemplate> {
  const sizeError = uploadSizeError(file);
  if (sizeError) throw new Error(sizeError);
  const data = new FormData();
  data.set("file", file);
  const response = await fetch(`${API_ROOT}/platform/excel-template`, {
    method: "POST",
    headers: authHeaders(activePlatformEmail()),
    body: data,
  });
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as { detail?: unknown } | null;
    invalidateSessionIfUnauthorized(response.status, problem?.detail);
    throw new ApiError(response.status, problem?.detail);
  }
  return (await response.json()) as PlatformExcelTemplate;
}

export const listPlatformInhouseStudents = (): Promise<InhouseStudent[]> =>
  request("/platform/inhouse-students");

export const getPlatformInhouseStudent = (membershipId: string): Promise<InhouseStudent> =>
  request(`/platform/inhouse-students/${membershipId}`);

export const listCompanyInhouseStudents = (): Promise<InhouseStudent[]> =>
  tenantRequest("/inhouse-students");

export const getCompanyInhouseStudent = (membershipId: string): Promise<InhouseStudent> =>
  tenantRequest(`/inhouse-students/${membershipId}`);

export const getPlatformPersonProfile = (membershipId: string): Promise<UserProfile> =>
  request(`/platform/inhouse-students/${membershipId}/profile`);

export const updatePlatformPersonProfile = (
  membershipId: string,
  payload: UserProfileUpdate,
): Promise<UserProfile> =>
  request(`/platform/inhouse-students/${membershipId}/profile`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });

export const listPlatformCompanyRoles = (tenantId: string): Promise<TenantRole[]> =>
  request(`/platform/tenants/${tenantId}/roles`);

export const invitePlatformUser = (
  tenantId: string,
  payload: {
    email: string;
    display_name: string;
    role: string;
    password?: string;
    workforce_type?: string;
  },
): Promise<StaffInviteResult> =>
  request(`/platform/tenants/${tenantId}/invitations`, {
    method: "POST",
    body: JSON.stringify(payload),
  });

export const downloadPlatformExcelTimesheet = (
  timesheetId: string,
  fileName: string,
): Promise<void> =>
  saveExcelTimesheet(
    `/platform/excel-timesheets/${timesheetId}/download`,
    fileName,
    activePlatformEmail(),
  );

export const downloadCompanyExcelTimesheet = (
  membershipId: string,
  timesheetId: string,
  fileName: string,
): Promise<void> =>
  saveExcelTimesheet(
    `/t/${activeTenantSlug()}/inhouse-students/${membershipId}/timesheets/${timesheetId}/download`,
    fileName,
    activeUserEmail(),
  );

async function saveExcelTimesheet(path: string, fileName: string, email: string): Promise<void> {
  const response = await fetch(`${API_ROOT}${path}`, { headers: authHeaders(email) });
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as { detail?: unknown } | null;
    invalidateSessionIfUnauthorized(response.status, problem?.detail);
    throw new ApiError(response.status, problem?.detail);
  }
  const url = URL.createObjectURL(await response.blob());
  const link = window.document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

