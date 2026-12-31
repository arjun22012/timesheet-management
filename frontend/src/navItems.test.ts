import { describe, expect, it } from "vitest";

import { navItemsForSession, type AuthSession } from "./authSession";

function session(
  role: string,
  persona: AuthSession["persona"] = "company_admin",
  permissions: string[] = [],
): AuthSession {
  return {
    email: `${role.toLowerCase()}@example.com`,
    displayName: role,
    persona,
    tenantSlug: "gft",
    membershipRole: role,
    permissions,
    isPlatformAdmin: false,
    accessToken: "test.token",
  };
}

describe("navItemsForSession role gates", () => {
  it("limits company admin to full admin nav including users", () => {
    const paths = navItemsForSession(session("COMPANY_ADMIN")).map((item) => item.to);
    expect(paths).toContain("/staff");
    expect(paths).not.toContain("/inhouse-students");
    expect(paths).not.toContain("/employees");
    expect(paths).toContain("/accounts");
    expect(paths).toContain("/audit");
  });

  it("gives operations managers full company ops except user management", () => {
    const paths = navItemsForSession(session("OPERATIONS_MANAGER")).map((item) => item.to);
    expect(paths).not.toContain("/staff");
    expect(paths).not.toContain("/inhouse-students");
    expect(paths).not.toContain("/employees");
    expect(paths).toContain("/accounts");
    expect(paths).toContain("/audit");
    expect(paths).toContain("/operations/clients");
    expect(paths).toContain("/operations/vendors");
    expect(paths).toContain("/operations/implementations");
    expect(paths).toContain("/operations/mapping");
    expect(paths).toContain("/timesheets");
  });

  it("builds nav from custom role permissions", () => {
    const paths = navItemsForSession(
      session("SITE_LEAD", "company_admin", [
        "workforce.read",
        "documents.read",
        "audit.read",
        "notifications.read",
      ]),
    ).map((item) => item.to);
    expect(paths).not.toContain("/staff");
    expect(paths).not.toContain("/operations/clients");
    expect(paths).not.toContain("/accounts");
    expect(paths).not.toContain("/employees");
    expect(paths).toContain("/workforce");
    expect(paths).not.toContain("/documents");
    expect(paths).toContain("/audit");
  });

  it("leaves Upload docs, Repository, and Doc settings out of every role menu", () => {
    const roles: Array<[string, AuthSession["persona"], string[]]> = [
      ["COMPANY_ADMIN", "company_admin", []],
      ["OPERATIONS_MANAGER", "company_admin", []],
      ["COMPLIANCE_MANAGER", "company_admin", []],
      ["FINANCE_MANAGER", "accounts", []],
      ["WORKER", "employee", []],
      ["CLIENT_REVIEWER", "timesheet_reviewer", []],
      ["TIMESHEET_APPROVER", "timesheet_reviewer", []],
      [
        "DOCS_ONLY",
        "company_admin",
        ["documents.read", "documents.upload", "documents.governance", "documents.verify"],
      ],
    ];
    for (const [role, persona, permissions] of roles) {
      const paths = navItemsForSession(session(role, persona, permissions)).map((item) => item.to);
      expect(paths).not.toContain("/documents");
      expect(paths).not.toContain("/documents/upload");
      expect(paths).not.toContain("/documents/settings");
    }
  });

  it("exposes clients vendors implementations and mapping as Customer hover routes", () => {
    const paths = navItemsForSession(session("COMPANY_ADMIN")).map((item) => item.to);
    expect(paths).toContain("/operations/clients");
    expect(paths).toContain("/operations/vendors");
    expect(paths).toContain("/operations/implementations");
    expect(paths).toContain("/operations/mapping");
    expect(paths).not.toContain("/operations");
  });

  it("groups Client Vendor Implementation Mapping under Customer, not as top-level items", () => {
    const items = navItemsForSession(session("COMPANY_ADMIN"));
    const byPath = Object.fromEntries(items.map((item) => [item.to, item]));
    expect(byPath["/operations/clients"]?.label).toBe("Client");
    expect(byPath["/operations/vendors"]?.label).toBe("Vendor");
    expect(byPath["/operations/implementations"]?.label).toBe("Implementation");
    expect(byPath["/operations/mapping"]?.label).toBe("Mapping");
    expect(byPath["/operations/clients"]?.group).toBe("Customer");
    expect(byPath["/operations/vendors"]?.group).toBe("Customer");
    expect(byPath["/operations/implementations"]?.group).toBe("Customer");
    expect(byPath["/operations/mapping"]?.group).toBe("Customer");
    expect(items.map((item) => item.to)).not.toContain("/operations/customer");
    const clientIdx = items.findIndex((item) => item.to === "/operations/clients");
    const vendorIdx = items.findIndex((item) => item.to === "/operations/vendors");
    const implementationIdx = items.findIndex((item) => item.to === "/operations/implementations");
    const mappingIdx = items.findIndex((item) => item.to === "/operations/mapping");
    expect(vendorIdx).toBe(clientIdx + 1);
    expect(implementationIdx).toBe(vendorIdx + 1);
    expect(mappingIdx).toBe(implementationIdx + 1);
    const customerChildren = items.filter((item) => item.group === "Customer").map((item) => item.label);
    expect(customerChildren).toEqual(["Client", "Vendor", "Implementation", "Mapping"]);
  });

  it("keeps finance managers on accounts via legacy permissions", () => {
    const paths = navItemsForSession(session("FINANCE_MANAGER", "accounts")).map((item) => item.to);
    expect(paths).toEqual(["/home", "/accounts", "/notifications"]);
  });

  const superadminPaths = [
    "/platform",
    "/platform/invite",
    "/platform/inhouse-students",
    "/platform/timesheets",
    "/platform/companies",
    "/platform/credentials",
    "/platform/applications",
  ];
  const superadminLabels = [
    "Home",
    "Invite user",
    "Inhouse and students",
    "Timesheets",
    "Companies",
    "Credentials",
    "Company applications",
  ];

  it("gives the platform super admin the full platform menu and no company routes", () => {
    const items = navItemsForSession({
      email: "admin@platform.local",
      displayName: "Platform Admin",
      persona: "platform_admin",
      tenantSlug: null,
      membershipRole: null,
      permissions: [],
      isPlatformAdmin: true,
      accessToken: "test.token",
    });
    expect(items.map((item) => item.to)).toEqual(superadminPaths);
    expect(items.map((item) => item.label)).toEqual(superadminLabels);
    expect(items.map((item) => item.to)).not.toContain("/");
    expect(items.map((item) => item.to)).not.toContain("/timesheets");
    expect(items.map((item) => item.to)).not.toContain("/staff");
  });

  it("keeps the platform menu even with a leftover company membership", () => {
    const items = navItemsForSession({
      email: "admin@gftconnect.com",
      displayName: "GFT Connect Super Admin",
      // Stale / buggy login shape that previously expanded the full ops rail.
      persona: "company_admin",
      tenantSlug: "gft",
      membershipRole: "COMPANY_ADMIN",
      permissions: ["users.manage", "operations.clients", "timesheets.manage"],
      isPlatformAdmin: true,
      accessToken: "test.token",
    });
    expect(items.map((item) => item.to)).toEqual(superadminPaths);
    expect(items.map((item) => item.label)).toEqual(superadminLabels);
    expect(items.map((item) => item.to)).not.toContain("/home");
    expect(items.map((item) => item.to)).not.toContain("/staff");
    expect(items.map((item) => item.to)).not.toContain("/employees");
    expect(items.map((item) => item.to)).not.toContain("/operations/clients");
    expect(items.map((item) => item.to)).not.toContain("/workforce");
    expect(items.map((item) => item.to)).not.toContain("/timesheets");
  });

  // F-EP-2 / F-EP-4: workers get Timesheets, never staff Employee 360.
  it("keeps WORKER on timesheets without Employees", () => {
    const paths = navItemsForSession(session("WORKER", "employee")).map((item) => item.to);
    expect(paths).toContain("/timesheets");
    expect(paths).toContain("/profile");
    expect(paths).not.toContain("/employees");
    expect(paths).not.toContain("/staff");
    expect(paths).not.toContain("/workforce");
  });

  it("gives consultants Home, Timesheets, Profile, and Alerts", () => {
    const paths = navItemsForSession(
      session("CON", "employee", [
        "company.read",
        "notifications.read",
        "timesheets.fill",
        "timesheets.read",
      ]),
    ).map((item) => item.to);
    expect(paths).toEqual(["/home", "/timesheets", "/profile", "/notifications"]);
  });

  // F-EP-3: timesheet admin capability must not unlock Employees nav.
  it("does not expose Employees for timesheet-only custom roles", () => {
    const paths = navItemsForSession(
      session("TIMESHEET_LEAD", "company_admin", [
        "timesheets.read",
        "timesheets.manage",
        "notifications.read",
        "company.read",
      ]),
    ).map((item) => item.to);
    expect(paths).toContain("/timesheets");
    expect(paths).not.toContain("/employees");
    expect(paths).not.toContain("/workforce");
  });
});
