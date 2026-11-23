import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import * as api from "./api";
import { AuthProvider } from "./auth";
import { clearAuthSession, setAuthSession } from "./authSession";

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    listApplications: vi.fn(),
    activateTenant: vi.fn(),
    decideApplication: vi.fn(),
    devLogin: vi.fn(),
    fetchAuthStatus: vi.fn(),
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
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("company onboarding", () => {
  beforeEach(() => {
    clearAuthSession();
  });

  it("renders searchable locale dropdown defaults", () => {
    renderApp("/");

    expect(screen.getByRole("heading", { name: "Build your workforce workspace" })).toBeVisible();
    expect(screen.getByLabelText("Legal company name")).toBeVisible();
    expect(screen.getByRole("button", { name: "Jurisdiction: United Kingdom (GB)" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Country: United Kingdom (GB)" })).toBeVisible();
    expect(screen.getByRole("button", { name: "IANA timezone: Europe/London" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Locale: English (United Kingdom) — en-GB" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Currency: British Pound (GBP)" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Remove United Kingdom (GB)" })).toBeVisible();
    expect(screen.getByLabelText("Filter Operating countries")).toBeVisible();
    expect(screen.getByRole("button", { name: "Submit for review" })).toBeEnabled();
  });
});

describe("role-based login", () => {
  beforeEach(() => {
    clearAuthSession();
    vi.mocked(api.devLogin).mockReset();
  });

  it("shows role selection and demo credentials on the login hub", () => {
    renderApp("/login");
    expect(screen.getByRole("heading", { name: "Sign in by role" })).toBeVisible();
    expect(screen.getByRole("link", { name: /Platform admin/i })).toHaveAttribute(
      "href",
      "/login/platform",
    );
    expect(screen.getByRole("link", { name: /Employee portal/i })).toHaveAttribute(
      "href",
      "/login/employee",
    );
    expect(screen.getByText("admin@platform.local")).toBeVisible();
    expect(screen.getByText("demo-admin")).toBeVisible();
  });

  it("signs in a platform admin and routes to the review queue", async () => {
    vi.mocked(api.devLogin).mockResolvedValue({
      email: "admin@platform.local",
      display_name: "Platform Admin",
      persona: "platform_admin",
      is_platform_admin: true,
      tenant_slug: null,
      membership_role: null,
      memberships: [],
    });
    vi.mocked(api.listApplications).mockResolvedValue([]);

    renderApp("/login/platform");
    fireEvent.click(screen.getByRole("button", { name: /Use demo platform admin/i }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Company review queue" })).toBeVisible();
    });
    expect(api.devLogin).toHaveBeenCalledWith({
      email: "admin@platform.local",
      password: "demo-admin",
      persona: "platform_admin",
    });
  });

  it("redirects logged-out users from protected routes to login", async () => {
    renderApp("/platform");
    await waitFor(() => {
      expect(screen.getAllByRole("heading", { name: "Sign in by role" }).length).toBeGreaterThan(0);
    });
    expect(screen.queryByRole("heading", { name: "Company review queue" })).not.toBeInTheDocument();
  });
});

describe("platform activate refresh", () => {
  beforeEach(() => {
    clearAuthSession();
    setAuthSession({
      email: "admin@platform.local",
      displayName: "Platform Admin",
      persona: "platform_admin",
      tenantSlug: null,
      membershipRole: null,
      isPlatformAdmin: true,
    });
    vi.mocked(api.listApplications).mockReset();
    vi.mocked(api.activateTenant).mockReset();
  });

  it("shows ACTIVE status after activate without requiring a reload", async () => {
    const application: api.CompanyApplication = {
      id: "app-1",
      legal_name: "Activate Co",
      trading_name: "Activate Co",
      admin_name: "Ada Admin",
      admin_email: "ada@acme.co.uk",
      jurisdiction: "GB",
      status: "APPROVED",
      decision_reason: "Verified",
      tenant_id: "tenant-1",
      tenant_status: "APPROVED",
      created_at: "2026-01-01T00:00:00Z",
    };
    let activated = false;

    vi.mocked(api.listApplications).mockImplementation(async () => [
      { ...application, tenant_status: activated ? "ACTIVE" : "APPROVED" },
    ]);
    vi.mocked(api.activateTenant).mockImplementation(async () => {
      activated = true;
      return {
        tenant: {
          id: "tenant-1",
          slug: "activate-co",
          legal_name: "Activate Co",
          display_name: "Activate Co",
          status: "ACTIVE",
          timezone: "Europe/London",
          locale: "en-GB",
          currency: "GBP",
        },
        invitation_preview: "var/mail/invite.eml",
      };
    });

    renderApp("/platform");

    const activateButton = await screen.findByRole("button", { name: "Activate and send invite" });
    expect(activateButton).toBeEnabled();
    expect(screen.getAllByText("APPROVED").length).toBeGreaterThan(0);

    await act(async () => {
      fireEvent.click(activateButton);
    });

    await waitFor(() => {
      expect(api.activateTenant).toHaveBeenCalledWith("tenant-1");
    });
    await waitFor(() => {
      expect(screen.getByText(/Activated/)).toBeVisible();
      expect(screen.getByText(/var\/mail\/invite\.eml/)).toBeVisible();
    });
    expect(screen.getAllByText("ACTIVE").length).toBeGreaterThan(0);
  });
});
