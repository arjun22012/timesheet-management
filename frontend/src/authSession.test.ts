import { afterEach, describe, expect, it } from "vitest";

import {
  clearAuthSession,
  getAuthSession,
  setAuthSession,
  type AuthSession,
} from "./authSession";

function sessionWithExp(exp: number): AuthSession {
  const body = btoa(JSON.stringify({ email: "admin@example.com", exp }))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return {
    email: "admin@example.com",
    displayName: "Admin",
    persona: "company_admin",
    tenantSlug: "gft-2",
    membershipRole: "COMPANY_ADMIN",
    permissions: [],
    isPlatformAdmin: false,
    accessToken: `${body}.fakesig`,
  };
}

afterEach(() => {
  clearAuthSession();
});

describe("authSession expiry", () => {
  it("keeps a future-dated session", () => {
    setAuthSession(sessionWithExp(Math.floor(Date.now() / 1000) + 3600));
    expect(getAuthSession()?.email).toBe("admin@example.com");
  });

  it("clears an expired session on read", () => {
    setAuthSession(sessionWithExp(Math.floor(Date.now() / 1000) - 30));
    expect(getAuthSession()).toBeNull();
  });

  it("stores the session in sessionStorage and drops a leftover localStorage token", () => {
    localStorage.setItem("gftconnect.auth.session", "legacy");
    setAuthSession(sessionWithExp(Math.floor(Date.now() / 1000) + 3600));
    expect(sessionStorage.getItem("gftconnect.auth.session")).toBeTruthy();
    expect(localStorage.getItem("gftconnect.auth.session")).toBeNull();
  });
});
