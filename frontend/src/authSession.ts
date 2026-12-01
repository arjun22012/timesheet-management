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
  accessToken: string;
};

const STORAGE_KEY = "gftconnect.auth.session";
const listeners = new Set<() => void>();

let currentSession: AuthSession | null = readStoredSession();

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function tokenExpired(accessToken: string): boolean {
  try {
    const body = accessToken.split(".", 1)[0];
    if (!body) return true;
    const padded = body + "=".repeat((4 - (body.length % 4)) % 4);
    const json = JSON.parse(atob(padded.replace(/-/g, "+").replace(/_/g, "/"))) as {
      exp?: unknown;
    };
    return typeof json.exp !== "number" || json.exp * 1000 <= Date.now();
  } catch {
    return true;
  }
}

function readStoredSession(): AuthSession | null {
  try {
    const store = storage();
    const raw = store?.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (!parsed.accessToken || !parsed.email) return null;
    if (tokenExpired(parsed.accessToken)) {
      store?.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function emit() {
  for (const listener of listeners) listener();
}

export function getAuthSession(): AuthSession | null {
  if (currentSession && tokenExpired(currentSession.accessToken)) {
    clearAuthSession();
    return null;
  }
  return currentSession;
}

export function subscribeAuth(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setAuthSession(session: AuthSession | null): void {
  currentSession = session;
  const store = storage();
  if (store) {
    if (session) {
      store.setItem(STORAGE_KEY, JSON.stringify(session));
    } else {
      store.removeItem(STORAGE_KEY);
    }
  }
  emit();
}

export function clearAuthSession(): void {
  setAuthSession(null);
}

export function getSessionEmail(fallback?: string): string | undefined {
  return currentSession?.email ?? fallback;
}

export function getSessionTenantSlug(fallback = ""): string {
  return currentSession?.tenantSlug ?? fallback;
}

export function getAccessToken(): string | undefined {
  return currentSession?.accessToken;
}

export const PERSONA_HOME: Record<AppPersona, string> = {
  platform_admin: "/platform",
  company_admin: "/home",
  employee: "/home",
  timesheet_reviewer: "/home",
  accounts: "/home",
};

export function personaFromMembership(
  isPlatformAdmin: boolean,
  membershipRole: string | null,
): AppPersona {
  if (isPlatformAdmin && !membershipRole) return "platform_admin";
  switch ((membershipRole || "").toUpperCase()) {
    case "WORKER":
      return "employee";
    case "CLIENT_REVIEWER":
    case "TIMESHEET_APPROVER":
      return "timesheet_reviewer";
    case "FINANCE_MANAGER":
      return "accounts";
    case "OPERATIONS_MANAGER":
    case "COMPLIANCE_MANAGER":
    case "COMPANY_ADMIN":
      return "company_admin";
    default:
      return isPlatformAdmin ? "platform_admin" : "company_admin";
  }
}

export function navItemsForSession(
  session: AuthSession | null,
): Array<{ to: string; label: string }> {
  if (!session) {
    return [
      { to: "/", label: "Apply" },
      { to: "/login", label: "Sign in" },
    ];
  }
  if (session.persona === "platform_admin" && !session.tenantSlug) {
    return [
      { to: "/platform", label: "Credentials" },
      { to: "/", label: "Apply" },
    ];
  }

  const role = (session.membershipRole ?? "").toUpperCase();
  // Super admin in a tenant inherits company-admin navigation, plus platform console.
  const operationsNav = [
    { to: "/operations/clients", label: "Clients" },
    { to: "/operations/vendors", label: "Vendors" },
    { to: "/operations/implementations", label: "Implementations" },
    { to: "/operations/mapping", label: "Mapping" },
  ] as const;

  if (session.isPlatformAdmin && session.tenantSlug && role === "COMPANY_ADMIN") {
    return [
      { to: "/platform", label: "Platform" },
      { to: "/home", label: "Home" },
      { to: "/staff", label: "Users" },
      ...operationsNav,
      { to: "/workforce", label: "Workforce" },
      { to: "/documents/upload", label: "Upload docs" },
      { to: "/documents", label: "Repository" },
      { to: "/documents/settings", label: "Doc settings" },
      { to: "/timesheets", label: "Timesheets" },
      { to: "/accounts", label: "Accounts" },
      { to: "/notifications", label: "Alerts" },
      { to: "/audit", label: "Audit" },
    ];
  }

  switch (role) {
    case "COMPANY_ADMIN":
      return [
        { to: "/home", label: "Home" },
        { to: "/staff", label: "Users" },
        ...operationsNav,
        { to: "/workforce", label: "Workforce" },
        { to: "/documents/upload", label: "Upload docs" },
        { to: "/documents", label: "Repository" },
        { to: "/documents/settings", label: "Doc settings" },
        { to: "/timesheets", label: "Timesheets" },
        { to: "/accounts", label: "Accounts" },
        { to: "/notifications", label: "Alerts" },
        { to: "/audit", label: "Audit" },
      ];
    case "OPERATIONS_MANAGER":
      return [
        { to: "/home", label: "Home" },
        ...operationsNav,
        { to: "/workforce", label: "Workforce" },
        { to: "/documents/upload", label: "Upload docs" },
        { to: "/documents", label: "Repository" },
        { to: "/documents/settings", label: "Doc settings" },
        { to: "/timesheets", label: "Timesheets" },
        { to: "/notifications", label: "Alerts" },
      ];
    case "COMPLIANCE_MANAGER":
      // Operations APIs stay manager-only; compliance keeps workforce + documents + audit.
      return [
        { to: "/home", label: "Home" },
        { to: "/workforce", label: "Workforce" },
        { to: "/documents/upload", label: "Upload docs" },
        { to: "/documents", label: "Repository" },
        { to: "/documents/settings", label: "Doc settings" },
        { to: "/audit", label: "Audit" },
        { to: "/notifications", label: "Alerts" },
      ];
    case "FINANCE_MANAGER":
      return [
        { to: "/home", label: "Home" },
        { to: "/accounts", label: "Accounts" },
        { to: "/notifications", label: "Alerts" },
      ];
    case "WORKER":
    case "CLIENT_REVIEWER":
    case "TIMESHEET_APPROVER":
      return [
        { to: "/home", label: "Home" },
        { to: "/timesheets", label: "Timesheets" },
        { to: "/notifications", label: "Alerts" },
      ];
    default:
      switch (session.persona) {
        case "employee":
        case "timesheet_reviewer":
          return [
            { to: "/home", label: "Home" },
            { to: "/timesheets", label: "Timesheets" },
            { to: "/notifications", label: "Alerts" },
          ];
        case "accounts":
          return [
            { to: "/home", label: "Home" },
            { to: "/accounts", label: "Accounts" },
            { to: "/notifications", label: "Alerts" },
          ];
        case "company_admin":
          return [
            { to: "/home", label: "Home" },
            { to: "/notifications", label: "Alerts" },
          ];
        default:
          return [{ to: "/login", label: "Sign in" }];
      }
  }
}
