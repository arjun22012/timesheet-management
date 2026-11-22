export type AppPersona =
  | "platform_admin"
  | "company_admin"
  | "employee"
  | "timesheet_reviewer"
  | "accounts";

export type AuthSession = {
  email: string;
  displayName: string;
  persona: AppPersona;
  tenantSlug: string | null;
  membershipRole: string | null;
  isPlatformAdmin: boolean;
};

export type DemoAccount = {
  persona: AppPersona;
  label: string;
  description: string;
  email: string;
  password: string;
  displayName: string;
  tenantSlug: string | null;
  membershipRole: string | null;
  isPlatformAdmin: boolean;
  homePath: string;
  loginPath: string;
};

/** Local/dev demo users aligned with backend seed data. */
export const DEMO_ACCOUNTS: DemoAccount[] = [
  {
    persona: "platform_admin",
    label: "Platform admin",
    description: "Review company applications and activate tenants.",
    email: "admin@platform.local",
    password: "demo-admin",
    displayName: "Platform Admin",
    tenantSlug: null,
    membershipRole: null,
    isPlatformAdmin: true,
    homePath: "/platform",
    loginPath: "/login/platform",
  },
  {
    persona: "company_admin",
    label: "Company admin",
    description: "Operate clients, workforce, documents, and tenant settings.",
    email: "owner@acme.local",
    password: "demo-owner",
    displayName: "Acme Demo Ltd Owner",
    tenantSlug: "acme-demo",
    membershipRole: "COMPANY_ADMIN",
    isPlatformAdmin: false,
    homePath: "/operations",
    loginPath: "/login/company",
  },
  {
    persona: "employee",
    label: "Employee portal",
    description: "Submit and correct personal timesheets.",
    email: "avery.worker@example.com",
    password: "demo-employee",
    displayName: "Avery Worker",
    tenantSlug: "acme-demo",
    membershipRole: "WORKER",
    isPlatformAdmin: false,
    homePath: "/timesheets",
    loginPath: "/login/employee",
  },
  {
    persona: "timesheet_reviewer",
    label: "Timesheet reviewer",
    description: "Client/employer review of submitted timesheets.",
    email: "client-reviewer@acme-demo.local",
    password: "demo-reviewer",
    displayName: "Client Reviewer",
    tenantSlug: "acme-demo",
    membershipRole: "CLIENT_REVIEWER",
    isPlatformAdmin: false,
    homePath: "/timesheets",
    loginPath: "/login/reviewer",
  },
  {
    persona: "accounts",
    label: "Accounts / finance",
    description: "Invoicing, payments, and outstanding balances.",
    email: "finance@acme-demo.local",
    password: "demo-finance",
    displayName: "Finance Manager",
    tenantSlug: "acme-demo",
    membershipRole: "FINANCE_MANAGER",
    isPlatformAdmin: false,
    homePath: "/accounts",
    loginPath: "/login/accounts",
  },
];

export const PERSONA_HOME: Record<AppPersona, string> = Object.fromEntries(
  DEMO_ACCOUNTS.map((account) => [account.persona, account.homePath]),
) as Record<AppPersona, string>;

const STORAGE_KEY = "workforce.auth.session";
const listeners = new Set<() => void>();

let currentSession: AuthSession | null = readStoredSession();

function readStoredSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AuthSession;
  } catch {
    return null;
  }
}

function emit() {
  for (const listener of listeners) listener();
}

export function getAuthSession(): AuthSession | null {
  return currentSession;
}

export function subscribeAuth(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setAuthSession(session: AuthSession | null): void {
  currentSession = session;
  if (session) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } else {
    localStorage.removeItem(STORAGE_KEY);
  }
  emit();
}

export function clearAuthSession(): void {
  setAuthSession(null);
}

export function getSessionEmail(fallback?: string): string | undefined {
  return currentSession?.email ?? fallback;
}

export function getSessionTenantSlug(fallback = "acme-demo"): string {
  return currentSession?.tenantSlug ?? fallback;
}

export function findDemoAccount(email: string, password: string, persona?: AppPersona): DemoAccount | null {
  const normalized = email.trim().toLowerCase();
  return (
    DEMO_ACCOUNTS.find(
      (account) =>
        account.email === normalized &&
        account.password === password &&
        (persona ? account.persona === persona : true),
    ) ?? null
  );
}

export function demoAccountToSession(account: DemoAccount): AuthSession {
  return {
    email: account.email,
    displayName: account.displayName,
    persona: account.persona,
    tenantSlug: account.tenantSlug,
    membershipRole: account.membershipRole,
    isPlatformAdmin: account.isPlatformAdmin,
  };
}

export const SHOW_DEMO_CREDENTIALS = import.meta.env.DEV || import.meta.env.MODE === "development";
