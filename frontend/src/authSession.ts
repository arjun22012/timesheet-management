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
  tenantName?: string | null;
  membershipRole: string | null;
  permissions: string[];
  isPlatformAdmin: boolean;
  accessToken: string;
  workforceType?: string | null;
};

const STORAGE_KEY = "gftconnect.auth.session";
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

function dropLegacyLocalSession(): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore private-mode storage failures.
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
  dropLegacyLocalSession();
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
    if (!Array.isArray(parsed.permissions)) {
      parsed.permissions = [];
    }
    // Normalize stale sessions from when platform admins inherited a company membership.
    if (parsed.isPlatformAdmin) {
      parsed.persona = "platform_admin";
      parsed.tenantSlug = null;
      parsed.membershipRole = null;
      parsed.permissions = [];
    }
    return parsed;
  } catch {
    return null;
  }
}

let currentSession: AuthSession | null = readStoredSession();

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
  dropLegacyLocalSession();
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

export function isSessionResetPath(pathname: string): boolean {
  return pathname.startsWith("/reset-password/") || pathname.startsWith("/invitations/");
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

const ELEVATED = new Set(["COMPANY_ADMIN", "OPERATIONS_MANAGER"]);

/** Full permission sets for reserved elevated membership types. */
export const ELEVATED_PERMISSIONS: Record<string, string[]> = {
  COMPANY_ADMIN: [
    "users.manage",
    "workforce.private.read",
    "operations.clients",
    "operations.vendors",
    "operations.implementations",
    "operations.mapping",
    "workforce.read",
    "workforce.manage",
    "workforce.documents",
    "documents.read",
    "documents.upload",
    "documents.governance",
    "documents.verify",
    "timesheets.read",
    "timesheets.manage",
    "timesheets.fill",
    "timesheets.approve",
    "accounts.read",
    "accounts.manage",
    "audit.read",
    "notifications.read",
    "company.read",
    "company.configure",
  ],
  OPERATIONS_MANAGER: [
    "operations.clients",
    "operations.vendors",
    "operations.implementations",
    "operations.mapping",
    "workforce.read",
    "workforce.manage",
    "workforce.documents",
    "documents.read",
    "documents.upload",
    "documents.governance",
    "documents.verify",
    "timesheets.read",
    "timesheets.manage",
    "timesheets.fill",
    "timesheets.approve",
    "accounts.read",
    "accounts.manage",
    "audit.read",
    "notifications.read",
    "company.read",
    "company.configure",
  ],
};

const LEGACY_PERMISSIONS: Record<string, string[]> = {
  FINANCE_MANAGER: ["accounts.read", "accounts.manage", "notifications.read", "company.read"],
  COMPLIANCE_MANAGER: [
    "workforce.read",
    "workforce.private.read",
    "workforce.documents",
    "documents.read",
    "documents.upload",
    "documents.governance",
    "documents.verify",
    "audit.read",
    "notifications.read",
    "company.read",
  ],
  TIMESHEET_APPROVER: ["timesheets.read", "timesheets.approve", "notifications.read", "company.read"],
  CLIENT_REVIEWER: ["timesheets.read", "timesheets.approve", "notifications.read", "company.read"],
  WORKER: ["timesheets.read", "timesheets.fill", "notifications.read", "company.read"],
};

export function permissionsForSession(session: AuthSession | null): Set<string> {
  if (!session) return new Set();
  const role = (session.membershipRole ?? "").toUpperCase();
  if (ELEVATED_PERMISSIONS[role]) {
    return new Set(ELEVATED_PERMISSIONS[role]);
  }
  if (session.permissions?.length) {
    return new Set(session.permissions.map((item) => item.toLowerCase()));
  }
  if (LEGACY_PERMISSIONS[role]) {
    return new Set(LEGACY_PERMISSIONS[role]);
  }
  return new Set();
}

export function sessionHasPermission(session: AuthSession | null, permission: string): boolean {
  return permissionsForSession(session).has(permission.toLowerCase());
}

export function sessionHasAnyPermission(
  session: AuthSession | null,
  permissions: string[],
): boolean {
  const granted = permissionsForSession(session);
  return permissions.some((permission) => granted.has(permission.toLowerCase()));
}

export function personaFromMembership(
  isPlatformAdmin: boolean,
  membershipRole: string | null,
  permissions: string[] = [],
): AppPersona {
  // Platform super admin never collapses into a tenant persona — credentials console only.
  if (isPlatformAdmin) return "platform_admin";
  const role = (membershipRole || "").toUpperCase();
  if (ELEVATED.has(role) || role === "COMPLIANCE_MANAGER") return "company_admin";
  switch (role) {
    case "WORKER":
      return "employee";
    case "CLIENT_REVIEWER":
    case "TIMESHEET_APPROVER":
      return "timesheet_reviewer";
    case "FINANCE_MANAGER":
      return "accounts";
    default:
      break;
  }
  const granted = new Set(permissions.map((item) => item.toLowerCase()));
  if (
    granted.has("users.manage") ||
    granted.has("workforce.manage") ||
    granted.has("operations.clients") ||
    granted.has("timesheets.manage")
  ) {
    return "company_admin";
  }
  if (granted.has("accounts.manage") || granted.has("accounts.read")) {
    return "accounts";
  }
  if (granted.has("timesheets.approve")) return "timesheet_reviewer";
  if (granted.has("timesheets.fill")) return "employee";
  return "company_admin";
}

export type NavItem = {
  to: string;
  label: string;
  /** Left-rail super-section only (not a route). */
  group?: string;
};

export function navItemsForSession(session: AuthSession | null): NavItem[] {
  if (!session) {
    return [
      { to: "/", label: "Home" },
      { to: "/apply", label: "Application" },
      { to: "/login", label: "Sign in" },
    ];
  }

  // Super admin stays on platform pages — even if a leftover tenant membership
  // is attached to the login response or a stale local session.
  if (session.isPlatformAdmin || session.persona === "platform_admin") {
    return [
      { to: "/platform", label: "Home" },
      { to: "/platform/invite", label: "Invite user" },
      { to: "/platform/inhouse-students", label: "Inhouse and students" },
      { to: "/platform/timesheets", label: "Timesheets" },
      { to: "/platform/companies", label: "Companies" },
      { to: "/platform/credentials", label: "Credentials" },
      { to: "/platform/applications", label: "Company applications" },
      { to: "/profile", label: "Profile" },
    ];
  }

  const granted = permissionsForSession(session);
  const items: NavItem[] = [{ to: "/home", label: "Home" }];

  if (granted.has("users.manage")) {
    items.push({ to: "/staff", label: "Users" });
    items.push({ to: "/inhouse-students", label: "Inhouse and students" });
  }
  if (
    granted.has("users.manage") ||
    granted.has("workforce.read") ||
    granted.has("workforce.manage")
  ) {
    items.push({ to: "/employees", label: "Employees" });
  }
  // Customer hover menu (left rail only): Client, Vendor, Implementation, Mapping.
  // Implementation stays nested under Customer; it is not a top-level sidebar item.
  if (granted.has("operations.clients")) {
    items.push({ to: "/operations/clients", label: "Client", group: "Customer" });
  }
  if (granted.has("operations.vendors")) {
    items.push({ to: "/operations/vendors", label: "Vendor", group: "Customer" });
  }
  if (granted.has("operations.implementations")) {
    items.push({
      to: "/operations/implementations",
      label: "Implementation",
      group: "Customer",
    });
  }
  if (granted.has("operations.mapping")) {
    items.push({ to: "/operations/mapping", label: "Mapping", group: "Customer" });
  }
  if (granted.has("workforce.read") || granted.has("workforce.manage")) {
    items.push({ to: "/workforce", label: "Workforce" });
  }
  if (granted.has("documents.upload") || granted.has("workforce.documents")) {
    items.push({ to: "/documents/upload", label: "Upload docs" });
  }
  if (granted.has("documents.read")) {
    items.push({ to: "/documents", label: "Repository" });
  }
  if (granted.has("documents.governance")) {
    items.push({ to: "/documents/settings", label: "Doc settings" });
  }
  if (
    granted.has("timesheets.read") ||
    granted.has("timesheets.manage") ||
    granted.has("timesheets.fill") ||
    granted.has("timesheets.approve")
  ) {
    items.push({ to: "/timesheets", label: "Timesheets" });
  }
  if (granted.has("accounts.read") || granted.has("accounts.manage")) {
    items.push({ to: "/accounts", label: "Accounts" });
  }
  if (granted.has("notifications.read") || granted.size > 0) {
    items.push({ to: "/notifications", label: "Alerts" });
  }
  if (granted.has("audit.read")) {
    items.push({ to: "/audit", label: "Audit" });
  }

  if (items.length === 1) {
    switch (session.persona) {
      case "employee":
        return [
          { to: "/home", label: "Home" },
          { to: "/timesheets", label: "Timesheets" },
          { to: "/profile", label: "Profile" },
          { to: "/notifications", label: "Alerts" },
        ];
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
      default:
        return [{ to: "/home", label: "Home" }, { to: "/notifications", label: "Alerts" }];
    }
  }

  if (session.persona === "employee" && !items.some((item) => item.to === "/profile")) {
    const timesheetsIndex = items.findIndex((item) => item.to === "/timesheets");
    const insertAt = timesheetsIndex >= 0 ? timesheetsIndex + 1 : items.length;
    items.splice(insertAt, 0, { to: "/profile", label: "Profile" });
  }

  return items;
}
