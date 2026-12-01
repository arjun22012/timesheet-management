import { describe, expect, it } from "vitest";

import { navItemsForSession, type AuthSession } from "./authSession";

function session(role: string, persona: AuthSession["persona"] = "company_admin"): AuthSession {
  return {
    email: `${role.toLowerCase()}@example.com`,
    displayName: role,
    persona,
    tenantSlug: "gft",
    membershipRole: role,
    isPlatformAdmin: false,
    accessToken: "test.token",
  };
}

describe("navItemsForSession role gates", () => {
  it("limits company admin to full admin nav including users", () => {
    const paths = navItemsForSession(session("COMPANY_ADMIN")).map((item) => item.to);
    expect(paths).toContain("/staff");
    expect(paths).toContain("/accounts");
    expect(paths).toContain("/audit");
  });

  it("hides user management from operations managers", () => {
    const paths = navItemsForSession(session("OPERATIONS_MANAGER")).map((item) => item.to);
    expect(paths).not.toContain("/staff");
    expect(paths).not.toContain("/accounts");
    expect(paths).toContain("/operations/clients");
    expect(paths).toContain("/operations/vendors");
    expect(paths).toContain("/operations/implementations");
    expect(paths).toContain("/operations/mapping");
    expect(paths).toContain("/timesheets");
  });

  it("limits compliance managers to workforce, documents, and audit", () => {
    const paths = navItemsForSession(session("COMPLIANCE_MANAGER")).map((item) => item.to);
    expect(paths).not.toContain("/staff");
    expect(paths).not.toContain("/operations");
    expect(paths).not.toContain("/operations/clients");
    expect(paths).not.toContain("/operations/mapping");
    expect(paths).not.toContain("/accounts");
    expect(paths).not.toContain("/timesheets");
    expect(paths).toContain("/workforce");
    expect(paths).toContain("/documents");
    expect(paths).toContain("/documents/upload");
    expect(paths).toContain("/documents/settings");
    expect(paths).toContain("/audit");
  });

  it("exposes document upload and repository as separate nav routes for admins", () => {
    const paths = navItemsForSession(session("COMPANY_ADMIN")).map((item) => item.to);
    expect(paths).toContain("/documents/upload");
    expect(paths).toContain("/documents");
    expect(paths).toContain("/documents/settings");
  });

  it("exposes clients vendors implementations and mapping as separate nav routes", () => {
    const paths = navItemsForSession(session("COMPANY_ADMIN")).map((item) => item.to);
    expect(paths).toContain("/operations/clients");
    expect(paths).toContain("/operations/vendors");
    expect(paths).toContain("/operations/implementations");
    expect(paths).toContain("/operations/mapping");
    expect(paths).not.toContain("/operations");
  });

  it("keeps finance managers on accounts", () => {
    const paths = navItemsForSession(session("FINANCE_MANAGER", "accounts")).map((item) => item.to);
    expect(paths).toEqual(["/home", "/accounts", "/notifications"]);
  });

  it("gives platform super admin company admin timesheet nav inside a tenant", () => {
    const paths = navItemsForSession({
      ...session("COMPANY_ADMIN", "company_admin"),
      isPlatformAdmin: true,
    }).map((item) => item.to);
    expect(paths).toContain("/platform");
    expect(paths).toContain("/timesheets");
    expect(paths).toContain("/staff");
  });
});
