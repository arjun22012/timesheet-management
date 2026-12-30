import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import * as api from "./api";
import { AuthProvider } from "./auth";
import { clearAuthSession, setAuthSession } from "./authSession";

function testAccessToken(hoursValid = 12): string {
  const payload = btoa(
    JSON.stringify({ email: "admin@gftconnect.com", exp: Math.floor(Date.now() / 1000) + hoursValid * 3600 }),
  )
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `${payload}.testdsig`;
}

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    listApplications: vi.fn().mockResolvedValue([]),
    listPlatformCredentials: vi.fn().mockResolvedValue([]),
    listPlatformTenants: vi.fn().mockResolvedValue([]),
    listPlatformInhouseStudents: vi.fn().mockResolvedValue([]),
    listPlatformActivity: vi.fn().mockResolvedValue([]),
    getPlatformExcelTemplate: vi.fn().mockResolvedValue(null),
    login: vi.fn(),
    fetchAuthStatus: vi.fn().mockResolvedValue({
      app_name: "GFT Connect",
      mode: "development",
      demo_credentials_available: false,
      password_login: true,
      super_admin_email: "admin@gftconnect.com",
      dev_header_compat: true,
    }),
    listMemberships: vi.fn().mockResolvedValue([]),
    fetchWorkspaceDashboard: vi.fn().mockResolvedValue({
      tenant_slug: "gft",
      tenant_name: "GFT",
      role: "COMPANY_ADMIN",
      unread_notifications: 0,
      pending_timesheets: 0,
      review_queue: 0,
      active_timesheet_setups: 0,
      documents_expiring_30: 0,
      documents_expiring_90: 0,
      invoice_aging: [],
      quick_links: [],
    }),
    fetchInvoiceAging: vi.fn(),
    listWorkers: vi.fn().mockResolvedValue([]),
    listInvoices: vi.fn().mockResolvedValue([]),
    listStaff: vi.fn().mockResolvedValue([]),
    getTimesheetDashboard: vi.fn().mockResolvedValue({
      active_setups: [],
      pending_timesheets: [],
      review_queue: [],
    }),
    listTimesheets: vi.fn().mockResolvedValue([]),
    listTimesheetSetups: vi.fn().mockResolvedValue([]),
    listTimesheetPolicies: vi.fn().mockResolvedValue([]),
    listInboxNotifications: vi.fn().mockResolvedValue([]),
  };
});

function renderApp(path = "/") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter key={path} initialEntries={[path]} initialIndex={0}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function expectSuperadminMenu() {
  const menu = within(screen.getByRole("navigation", { name: "Primary navigation" }));
  expect(menu.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/platform");
  expect(menu.getByRole("link", { name: "Invite user" })).toHaveAttribute("href", "/platform/invite");
  expect(menu.getByRole("link", { name: "Inhouse and students" })).toHaveAttribute(
    "href",
    "/platform/inhouse-students",
  );
  expect(menu.getByRole("link", { name: "Timesheets" })).toHaveAttribute("href", "/platform/timesheets");
  expect(menu.getByRole("link", { name: "Companies" })).toHaveAttribute("href", "/platform/companies");
  expect(menu.getByRole("link", { name: "Credentials" })).toHaveAttribute("href", "/platform/credentials");
  expect(menu.getByRole("link", { name: "Company applications" })).toHaveAttribute("href", "/platform/applications");
}

describe("company onboarding", () => {
  beforeEach(() => {
    clearAuthSession();
  });

  it("renders searchable locale dropdown defaults", () => {
    renderApp("/apply");

    expect(screen.getByRole("heading", { name: "Apply to GFT Connect" })).toBeVisible();
    expect(screen.getByText(/reviewed by GFT Connect operators/i)).toBeVisible();
    expect(screen.getByLabelText("Legal company name")).toBeVisible();
    expect(screen.getByRole("button", { name: "Jurisdiction: United States (US)" })).toBeVisible();
    expect(screen.getByLabelText("EIN")).toBeVisible();
    expect(screen.getByRole("button", { name: /State:.*NY/i })).toBeVisible();
    expect(screen.getByRole("button", { name: "Operating countries: United States (US)" })).toBeVisible();
    expect(screen.queryByLabelText("Filter Operating countries")).not.toBeInTheDocument();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit for review" })).toBeEnabled();
  });

  it("opens Operating countries as a searchable multi-select dropdown", () => {
    renderApp("/apply");
    fireEvent.click(screen.getByRole("button", { name: "Operating countries: United States (US)" }));
    expect(screen.getByLabelText("Filter Operating countries")).toBeVisible();
    expect(screen.getByRole("listbox")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Filter Operating countries"), { target: { value: "Canada" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Canada/i }));
    fireEvent.mouseDown(document.body);
    expect(
      screen.getByRole("button", {
        name: /Operating countries:.*Canada \(CA\).*United States \(US\)|Operating countries:.*United States \(US\).*Canada \(CA\)/i,
      }),
    ).toBeVisible();
    expect(screen.queryByLabelText("Filter Operating countries")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit for review" })).toBeVisible();
  });
});

describe("password login", () => {
  beforeEach(() => {
    clearAuthSession();
    vi.mocked(api.login).mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows a single sign-in form without demo credential catalog", async () => {
    renderApp("/login");
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(screen.queryByLabelText("Local demo credentials")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Forgot password/i })).toBeVisible();
    expect(screen.getByLabelText("Work email")).toBeVisible();
    expect(screen.getByLabelText("Password")).toBeVisible();
  });

  it("keeps sign-in controls on a centered auth shell", () => {
    renderApp("/login");
    expect(document.querySelector(".app-shell.is-auth-shell")).toBeTruthy();
    expect(document.querySelector("main.auth-main")).toBeTruthy();
    expect(document.querySelector(".login-layout")).toBeTruthy();
    expect(document.querySelector("form.login-form-stack")).toBeTruthy();
    expect(document.querySelector(".app-header")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Primary" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "GFT Connect" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    expect(screen.queryByRole("link", { name: "Back to portal home" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Work email")).toBeVisible();
    expect(screen.getByLabelText("Password")).toBeVisible();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeVisible();
    expect(screen.getByRole("link", { name: /Forgot password/i })).toBeVisible();
    expect(screen.getByRole("link", { name: /Submit an application/i })).toHaveAttribute("href", "/apply");
  });

  it("shows the portal home cards at the site root", () => {
    renderApp("/");
    expect(screen.getByRole("heading", { name: "GFT Connect" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Application" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeVisible();
    const cards = [...document.querySelectorAll(".portal-home-card")];
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveAttribute("href", "/apply");
    expect(cards[1]).toHaveAttribute("href", "/login");
    expect(document.querySelectorAll(".portal-home-card-index")).toHaveLength(0);
    expect(screen.queryByText("01")).not.toBeInTheDocument();
    expect(screen.queryByText("02")).not.toBeInTheDocument();
    expect(document.querySelector(".app-shell.is-auth-shell")).toBeTruthy();
    expect(document.querySelector(".app-header")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Primary" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Work email")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Apply to GFT Connect" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Home" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Back to portal home" })).not.toBeInTheDocument();
  });

  it("sends a signed-in user from the root to the workspace", async () => {
    setAuthSession({
      email: "admin@gftconnect.com",
      displayName: "GFT Connect Super Admin",
      persona: "platform_admin",
      tenantSlug: null,
      membershipRole: null,
      permissions: [],
      isPlatformAdmin: true,
      accessToken: testAccessToken(),
    });
    vi.mocked(api.listPlatformCredentials).mockResolvedValue([]);
    vi.mocked(api.listPlatformTenants).mockResolvedValue([]);
    renderApp("/");
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Welcome GFT Connect Super Admin" })).toBeVisible();
    });
    expect(screen.queryByRole("heading", { name: "Application" })).not.toBeInTheDocument();
    expect(document.querySelector(".staff-topbar")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeVisible();
  });

  it("does not center the apply page with the auth shell", () => {
    renderApp("/apply");
    expect(document.querySelector(".app-shell.is-auth-shell")).toBeNull();
    expect(document.querySelector("main.auth-main")).toBeNull();
    expect(document.querySelector(".app-header")).toBeNull();
    expect(screen.getByRole("link", { name: "GFT Connect" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    expect(screen.queryByRole("link", { name: "Back to portal home" })).not.toBeInTheDocument();
  });

  it("opens forgot password on the same centered auth shell", () => {
    renderApp("/forgot-password");
    expect(screen.getByRole("heading", { name: "Forgot password" })).toBeVisible();
    expect(document.querySelector(".app-shell.is-auth-shell")).toBeTruthy();
    expect(document.querySelector("form.login-form-stack")).toBeNull();
    expect(screen.getByRole("link", { name: /Back to sign in/i })).toBeVisible();
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    expect(screen.queryByRole("link", { name: "Back to portal home" })).not.toBeInTheDocument();
  });

  it("signs in the super admin and routes to Home", async () => {
    vi.mocked(api.login).mockResolvedValue({
      email: "admin@gftconnect.com",
      display_name: "GFT Connect Super Admin",
      persona: "platform_admin",
      is_platform_admin: true,
      tenant_slug: null,
      membership_role: null,
      memberships: [],
      access_token: testAccessToken(),
      token_type: "bearer",
      app_name: "GFT Connect",
    });
    vi.mocked(api.listPlatformCredentials).mockResolvedValue([]);
    vi.mocked(api.listPlatformTenants).mockResolvedValue([]);

    renderApp("/login");
    const emailInput = screen.getAllByLabelText("Work email")[0];
    const form = emailInput.closest("form")!;
    fireEvent.change(emailInput, {
      target: { value: "admin@gftconnect.com" },
    });
    fireEvent.change(screen.getAllByLabelText("Password")[0], {
      target: { value: "ChangeMe-GFT-Admin-2026!" },
    });
    fireEvent.submit(form);

    await waitFor(() => {
      expect(api.login).toHaveBeenCalledWith({
        email: "admin@gftconnect.com",
        password: "ChangeMe-GFT-Admin-2026!",
      });
    });
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Welcome GFT Connect Super Admin" })).toBeVisible();
    });
    expectSuperadminMenu();
    expect(screen.queryByRole("link", { name: "Users" })).not.toBeInTheDocument();
  });

  it("redirects logged-out users from protected routes to login", async () => {
    renderApp("/platform");
    await waitFor(() => {
      expect(screen.getAllByRole("heading", { name: "Sign in" }).length).toBeGreaterThan(0);
    });
  });

  it("signs out an existing session and opens the reset page", async () => {
    setAuthSession({
      email: "admin@gftconnect.com",
      displayName: "GFT Connect Super Admin",
      persona: "platform_admin",
      tenantSlug: null,
      membershipRole: null,
      permissions: [],
      isPlatformAdmin: true,
      accessToken: testAccessToken(),
    });
    renderApp("/reset-password/session-reset-token");
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
    });
    expect(screen.queryByRole("heading", { name: /^Welcome/ })).not.toBeInTheDocument();
    expect(sessionStorage.getItem("gftconnect.auth.session")).toBeNull();
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: "Back to sign in" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    expect(screen.queryByRole("link", { name: "Back to portal home" })).not.toBeInTheDocument();
  });

  it("signs out an existing session and opens the invitation page", async () => {
    setAuthSession({
      email: "admin@gftconnect.com",
      displayName: "GFT Connect Super Admin",
      persona: "platform_admin",
      tenantSlug: null,
      membershipRole: null,
      permissions: [],
      isPlatformAdmin: true,
      accessToken: testAccessToken(),
    });
    renderApp("/invitations/session-reset-token");
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Accept invitation" })).toBeVisible();
    });
    expect(screen.queryByRole("heading", { name: /^Welcome/ })).not.toBeInTheDocument();
    expect(sessionStorage.getItem("gftconnect.auth.session")).toBeNull();
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    expect(screen.queryByRole("link", { name: "Back to portal home" })).not.toBeInTheDocument();
    expect(document.querySelector(".app-header")).toBeNull();
    expect(document.querySelector(".app-shell.is-auth-shell")).toBeTruthy();
    expect(document.querySelector(".invite-accept-layout")).toBeTruthy();
    expect(document.querySelector(".invite-accept-card")).toBeTruthy();
  });

  it("rejects a reset password that misses the existing safety rules", async () => {
    renderApp("/reset-password/session-reset-token");
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
    });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "Pass12!!" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "Pass12!!" } });
    fireEvent.click(screen.getByRole("button", { name: "Save password" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Password must include at least three numbers.",
    );
  });

  it("rejects an invitation password that misses the existing safety rules", async () => {
    renderApp("/invitations/session-reset-token");
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Accept invitation" })).toBeVisible();
    });
    fireEvent.change(screen.getByLabelText("Choose a password"), { target: { value: "Pass12!!" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Password must include at least three numbers.",
    );
  });

  it("sends old document addresses to the signed-in home", async () => {
    setAuthSession({
      email: "admin@example.com",
      displayName: "Company Admin",
      persona: "company_admin",
      tenantSlug: "gft",
      membershipRole: "COMPANY_ADMIN",
      permissions: [],
      isPlatformAdmin: false,
      accessToken: testAccessToken(),
    });
    renderApp("/documents/upload");
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Welcome Company Admin/ })).toBeVisible();
    });
    expect(screen.queryByRole("link", { name: "Upload docs" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Repository" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Doc settings" })).not.toBeInTheDocument();
  });

  it("signs the user out after three idle minutes", async () => {
    vi.useFakeTimers();
    setAuthSession({
      email: "admin@gftconnect.com",
      displayName: "GFT Connect Super Admin",
      persona: "platform_admin",
      tenantSlug: null,
      membershipRole: null,
      permissions: [],
      isPlatformAdmin: true,
      accessToken: testAccessToken(),
    });
    vi.mocked(api.listPlatformCredentials).mockResolvedValue([]);
    vi.mocked(api.listPlatformTenants).mockResolvedValue([]);
    renderApp("/platform");
    expect(screen.getByRole("heading", { name: "Welcome GFT Connect Super Admin" })).toBeVisible();
    await act(async () => {
      vi.advanceTimersByTime(3 * 60 * 1000 + 1000);
    });
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(sessionStorage.getItem("gftconnect.auth.session")).toBeNull();
  });
});
