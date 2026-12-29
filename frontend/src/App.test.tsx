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
    createPlatformTenant: vi.fn(),
    updatePlatformTenant: vi.fn(),
    activateTenant: vi.fn(),
    decideApplication: vi.fn(),
    clearApplication: vi.fn(),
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
    fetchWorkspaceDashboard: vi.fn(),
    fetchInvoiceAging: vi.fn(),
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
      expect(screen.getByRole("heading", { name: "User credentials" })).toBeVisible();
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

  it("signs in the super admin and routes to credentials", async () => {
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
      expect(screen.getByRole("heading", { name: "User credentials" })).toBeVisible();
    });
    expect(screen.getByRole("heading", { name: "Company filter" })).toBeVisible();
    expect(screen.getByText("Register company")).toBeVisible();
    expect(screen.getByText("Company credentials")).toBeVisible();
    expect(screen.getByText("Employee list")).toBeVisible();
    expect(screen.getByText("Add user")).toBeVisible();
    expect(screen.getByRole("navigation", { name: "Platform sections" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Company applications" })).toBeVisible();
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
    expect(screen.queryByRole("heading", { name: "User credentials" })).not.toBeInTheDocument();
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
    expect(screen.queryByRole("heading", { name: "User credentials" })).not.toBeInTheDocument();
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
    expect(screen.getByRole("heading", { name: "User credentials" })).toBeVisible();
    await act(async () => {
      vi.advanceTimersByTime(3 * 60 * 1000 + 1000);
    });
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(sessionStorage.getItem("gftconnect.auth.session")).toBeNull();
  });
});

describe("platform credentials screen", () => {
  beforeEach(() => {
    clearAuthSession();
    vi.mocked(api.listPlatformCredentials).mockResolvedValue([
      {
        membership_id: "mem-admin",
        tenant_id: "tenant-1",
        tenant_slug: "example",
        tenant_name: "Example Ltd",
        user_id: "user-1",
        email: "ada@example.com",
        display_name: "Ada Admin",
        role: "COMPANY_ADMIN",
        status: "ACTIVE",
        has_password: true,
        invited_at: new Date().toISOString(),
        accepted_at: new Date().toISOString(),
      },
      {
        membership_id: "mem-worker",
        tenant_id: "tenant-1",
        tenant_slug: "example",
        tenant_name: "Example Ltd",
        user_id: "user-2",
        email: "worker@example.com",
        display_name: "Wes Worker",
        role: "WORKER",
        status: "DISABLED",
        has_password: true,
        invited_at: new Date().toISOString(),
        accepted_at: new Date().toISOString(),
      },
    ]);
    vi.mocked(api.listPlatformTenants).mockResolvedValue([
      {
        id: "tenant-1",
        slug: "example",
        legal_name: "Example Ltd",
        display_name: "Example Ltd",
        ein: "12-3456789",
        status: "ACTIVE",
      },
    ]);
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
  });

  it("shows organized company and employee credential lists with actions", async () => {
    renderApp("/platform");
    await waitFor(() => {
      expect(screen.getByText("Company credentials")).toBeVisible();
    });
    expect(screen.getByRole("heading", { name: "Company filter" })).toBeVisible();
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Companies" })).toBeVisible();
    });
    expect(screen.getByRole("button", { name: /All companies/i })).toHaveTextContent("1 company");
    expect(screen.getByRole("button", { name: /Example Ltd, 2 users/i })).toBeVisible();
    expect(
      screen.getByRole("button", { name: /Example Ltd/i, pressed: false }),
    ).toHaveTextContent("2 users");
    expect(screen.getByText("Register company")).toBeVisible();
    expect(screen.getByRole("button", { name: "Company applications" })).toBeVisible();
    expectSuperadminMenu();
    expect(screen.queryByRole("link", { name: "Users" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Company credentials"));
    await waitFor(() => {
      expect(screen.getByText("Ada Admin")).toBeVisible();
    });
    expect(screen.getByRole("heading", { name: "Company credentials" })).toBeVisible();
    expect(screen.getByText("EIN 12-3456789")).toBeVisible();
    expect(document.querySelector(".company-identity-cell strong")?.textContent).toBe("Example Ltd");
    expect(screen.queryByText(/^example$/)).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Edit user" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Edit company" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Block" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Delete" }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    fireEvent.click(screen.getByText("Employee list"));
    await waitFor(() => {
      expect(screen.getByText("Wes Worker")).toBeVisible();
    });
    expect(screen.getAllByRole("button", { name: "Activate" }).length).toBeGreaterThan(0);
  });

  it("lists every company on All companies and scopes cards after a company is chosen", async () => {
    vi.mocked(api.listPlatformTenants).mockResolvedValue([
      {
        id: "tenant-1",
        slug: "example",
        legal_name: "Example Ltd",
        display_name: "Example Ltd",
        ein: "12-3456789",
        status: "ACTIVE",
      },
      {
        id: "tenant-2",
        slug: "gft",
        legal_name: "GenFusion Technologies LLC",
        display_name: "GFT",
        ein: "98-7654321",
        status: "ACTIVE",
      },
    ]);
    vi.mocked(api.listPlatformCredentials).mockResolvedValue([
      {
        membership_id: "mem-admin",
        tenant_id: "tenant-1",
        tenant_slug: "example",
        tenant_name: "Example Ltd",
        user_id: "user-1",
        email: "ada@example.com",
        display_name: "Ada Admin",
        role: "COMPANY_ADMIN",
        status: "ACTIVE",
        has_password: true,
        invited_at: new Date().toISOString(),
        accepted_at: new Date().toISOString(),
      },
      {
        membership_id: "mem-gft",
        tenant_id: "tenant-2",
        tenant_slug: "gft",
        tenant_name: "GFT",
        user_id: "user-3",
        email: "gft-admin@example.com",
        display_name: "Gia Admin",
        role: "COMPANY_ADMIN",
        status: "ACTIVE",
        has_password: true,
        invited_at: new Date().toISOString(),
        accepted_at: new Date().toISOString(),
      },
    ]);

    renderApp("/platform");
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Companies" })).toBeVisible();
    });
    expect(screen.getByRole("button", { name: /All companies/i })).toHaveTextContent("2 companies");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Example Ltd, 1 user/i })).toBeVisible();
    });
    expect(screen.getByRole("button", { name: /GenFusion Technologies LLC, 1 user/i })).toBeVisible();
    expect(screen.getByText("Register company")).toBeVisible();

    fireEvent.click(screen.getByText("Company credentials"));
    await waitFor(() => {
      expect(screen.getByText("Ada Admin")).toBeVisible();
    });
    expect(screen.getByText("Gia Admin")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /^Close$/ }));

    fireEvent.click(screen.getByRole("button", { name: /^GFT/i }));
    await waitFor(() => {
      expect(screen.queryByRole("heading", { name: "Companies" })).not.toBeInTheDocument();
    });
    expect(screen.queryByText("Register company")).not.toBeInTheDocument();
    expect(screen.getByText("Edit company")).toBeVisible();
    expect(screen.getByText("Add user")).toBeVisible();
    expect(screen.getByText("Company credentials")).toBeVisible();
    expect(screen.getByText("Employee list")).toBeVisible();
    expect(screen.getByRole("button", { name: "Company applications" })).toBeVisible();

    fireEvent.click(screen.getByText("Company credentials"));
    await waitFor(() => {
      expect(screen.getByText("Gia Admin")).toBeVisible();
    });
    expect(screen.queryByText("Ada Admin")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Close$/ }));

    fireEvent.click(screen.getByText("Add user"));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Add user" })).toBeVisible();
    });
    expect(screen.getByRole("option", { name: /GFT/i })).toBeVisible();
    expect(screen.queryByRole("option", { name: /Example Ltd/i })).not.toBeInTheDocument();
  });

  it("rejects an edit-user password that misses the existing safety rules", async () => {
    renderApp("/platform");
    fireEvent.click(await screen.findByText("Company credentials"));
    await waitFor(() => {
      expect(screen.getByText("Ada Admin")).toBeVisible();
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Edit user" })[0]);
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Edit user" })).toBeVisible();
    });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Pass12!!" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "Pass12!!" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Password must include at least three numbers.",
    );
  });

  it("rejects an add-user password that misses the existing safety rules", async () => {
    renderApp("/platform");
    fireEvent.click(await screen.findByText("Add user"));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Add user" })).toBeVisible();
    });
    fireEvent.change(screen.getByLabelText("Company"), { target: { value: "example" } });
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Pat User" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "pat@example.com" } });
    fireEvent.change(screen.getByLabelText("Temporary password (optional)"), {
      target: { value: "Pass12!!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add user" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Password must include at least three numbers.",
    );
  });

  it("register company dialog uses EIN, hides slug, and validates password", async () => {
    renderApp("/platform");
    fireEvent.click(await screen.findByRole("listitem", { name: "Register company" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Register company" })).toBeVisible();
    });
    expect(screen.queryByLabelText(/^slug$/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Slug (optional)")).not.toBeInTheDocument();
    expect(screen.queryByText(/first admin/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Company name")).toBeVisible();
    expect(screen.getByLabelText("Alias / display name")).toBeVisible();
    expect(screen.getByLabelText("Admin name")).toBeVisible();
    expect(screen.queryByText("Display name (optional)")).not.toBeInTheDocument();
    expect(screen.getByLabelText("EIN")).toBeVisible();
    expect(screen.getByLabelText("Email")).toBeVisible();
    expect(screen.getByLabelText("Password")).toBeVisible();
    expect(screen.getByLabelText("Confirm password")).toBeVisible();

    fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "Acme LLC" } });
    fireEvent.change(screen.getByLabelText("EIN"), { target: { value: "123456789" } });
    fireEvent.click(screen.getByRole("button", { name: "Register company" }));
    expect(await screen.findByText("Enter the display name.")).toBeVisible();
    expect(screen.getByText("Enter the admin name.")).toBeVisible();
    expect(api.createPlatformTenant).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Alias / display name"), { target: { value: "Acme" } });
    fireEvent.change(screen.getByLabelText("Admin name"), { target: { value: "Pat Admin" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "pat@acme.example" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "short" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "other" } });
    fireEvent.click(screen.getByRole("button", { name: "Register company" }));

    expect(await screen.findByText(/Password must be at least 8 characters/i)).toBeVisible();
    expect(screen.getByText(/Password and confirm password must match/i)).toBeVisible();
    expect(api.createPlatformTenant).not.toHaveBeenCalled();
  });

  it("lists pending company applications for approve/reject", async () => {
    vi.mocked(api.listApplications).mockResolvedValue([
      {
        id: "app-1",
        legal_name: "Pending Co LLC",
        trading_name: "Pending Co",
        admin_name: "Pat Pending",
        admin_email: "pat@pending.example",
        jurisdiction: "US",
        status: "SUBMITTED",
        decision_reason: null,
        tenant_id: null,
        tenant_status: null,
        created_at: new Date().toISOString(),
      },
    ]);
    renderApp("/platform");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Company applications" })).toBeVisible();
    });
    fireEvent.click(screen.getByRole("button", { name: "Company applications" }));
    await waitFor(() => {
      expect(screen.getByText("Pending Co")).toBeVisible();
    });
    expect(screen.getByRole("heading", { name: "Company applications" })).toBeVisible();
    expect(screen.getByText(/pat@pending.example/i)).toBeVisible();
    expect(screen.getByRole("button", { name: "Approve" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Reject" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Remove application" })).toBeVisible();
  });

  it("confirms before clearing a rejected company application", async () => {
    vi.mocked(api.listApplications).mockResolvedValue([
      {
        id: "app-rejected",
        legal_name: "Reject Verify LLC",
        trading_name: "Reject Verify",
        admin_name: "Reject Verifier",
        admin_email: "reject@example.com",
        jurisdiction: "US",
        status: "REJECTED",
        decision_reason: "Duplicate",
        tenant_id: null,
        tenant_status: null,
        created_at: new Date().toISOString(),
      },
    ]);
    vi.mocked(api.clearApplication).mockResolvedValue({
      id: "app-rejected",
      legal_name: "Reject Verify LLC",
      status: "REJECTED",
      cleared_invites: 0,
    });
    renderApp("/platform");
    fireEvent.click(await screen.findByRole("button", { name: "Company applications" }));
    await waitFor(() => {
      expect(screen.getByText("Reject Verify")).toBeVisible();
    });
    fireEvent.click(screen.getByRole("button", { name: "Clear rejected" }));
    expect(screen.getByRole("heading", { name: "Clear application" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Confirm clear" }));
    await waitFor(() => {
      expect(api.clearApplication).toHaveBeenCalledWith("app-rejected");
    });
  });
});
