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
