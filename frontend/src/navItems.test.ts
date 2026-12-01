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
    expect(paths).toContain("/accounts");
    expect(paths).toContain("/audit");
  });

  it("gives operations managers full company ops except user management", () => {
    const paths = navItemsForSession(session("OPERATIONS_MANAGER")).map((item) => item.to);
    expect(paths).not.toContain("/staff");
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
    expect(paths).toContain("/workforce");
    expect(paths).toContain("/documents");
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

  it("keeps finance managers on accounts via legacy permissions", () => {
    const paths = navItemsForSession(session("FINANCE_MANAGER", "accounts")).map((item) => item.to);
    expect(paths).toEqual(["/home", "/accounts", "/notifications"]);
  });

  it("keeps platform super admin on platform console only", () => {
    const paths = navItemsForSession({
      email: "admin@platform.local",
      displayName: "Platform Admin",
      persona: "platform_admin",
      tenantSlug: null,
      membershipRole: null,
      permissions: [],
      isPlatformAdmin: true,
      accessToken: "test.token",
    }).map((item) => item.to);
    expect(paths).toEqual(["/platform"]);
    expect(paths).not.toContain("/");
    expect(paths).not.toContain("/timesheets");
    expect(paths).not.toContain("/staff");
  });
});
