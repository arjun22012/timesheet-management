import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Profile } from "./Profile";
import { clearAuthSession, setAuthSession, type AuthSession } from "./authSession";

function testAccessToken(hoursValid = 12): string {
  const payload = btoa(
    JSON.stringify({
      email: "consultant@example.com",
      exp: Math.floor(Date.now() / 1000) + hoursValid * 3600,
    }),
  )
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `${payload}.testdsig`;
}

const authState = vi.hoisted(() => ({
  session: null as AuthSession | null,
}));

vi.mock("./auth", () => ({
  useAuth: () => ({ session: authState.session, logout: vi.fn() }),
}));

const api = vi.hoisted(() => ({
  getMyUserProfile: vi.fn(),
  updateMyUserProfile: vi.fn(),
  getPlatformUserProfile: vi.fn(),
  updatePlatformUserProfile: vi.fn(),
  getStaffUserProfile: vi.fn(),
  updateStaffUserProfile: vi.fn(),
  listMemberships: vi.fn(),
}));

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    ...api,
  };
});

const linkedProfile = {
  linked: true,
  user_id: "user-1",
  preferred_name: "Casey",
  legal_first_name: "Casey",
  legal_last_name: "Consultant",
  employee_number: "C200",
  status: "ACTIVE",
  work_email: "consultant@example.com",
  phone: "555-0100",
  address_line1: "100 Main Street",
  city: "Austin",
  region: "TX",
  postal_code: "78701",
  country: "US",
  can_edit: true,
};

describe("Profile", () => {
  beforeEach(() => {
    clearAuthSession();
    authState.session = {
      email: "consultant@example.com",
      displayName: "Casey Consultant",
      persona: "employee",
      tenantSlug: "gft",
      membershipRole: "CON",
      permissions: ["timesheets.fill", "timesheets.read"],
      isPlatformAdmin: false,
      accessToken: testAccessToken(),
    };
    setAuthSession(authState.session);
    api.getMyUserProfile.mockResolvedValue(linkedProfile);
    api.updateMyUserProfile.mockResolvedValue({
      ...linkedProfile,
      preferred_name: "Casey Updated",
    });
    api.listMemberships.mockResolvedValue([
      {
        tenant_id: "tenant-1",
        tenant_slug: "gft",
        tenant_name: "GFT",
        role: "CON",
        status: "ACTIVE",
      },
    ]);
  });

  it("shows Personal, Contact, and Mailing sections", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Profile />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(
      () => {
        expect(screen.getByRole("heading", { name: "Personal" })).toBeVisible();
      },
      { timeout: 5000 },
    );
    expect(screen.getByRole("heading", { name: "Contact" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Mailing address" })).toBeVisible();
    expect(screen.getByDisplayValue("C200")).toBeVisible();
    expect(screen.getByDisplayValue("100 Main Street")).toBeVisible();
    expect(screen.getByText("Company")).toBeVisible();
    expect(screen.getByText("GFT")).toBeVisible();
    expect(screen.getByRole("button", { name: "Save profile" })).toBeVisible();
    expect(screen.queryByText(/Refer a Friend/i)).not.toBeInTheDocument();
  });

  it("lets an unlinked admin edit the basic profile while keeping the banner", async () => {
    authState.session = {
      email: "admin@example.com",
      displayName: "Pat Admin",
      persona: "company_admin",
      tenantSlug: "gft",
      membershipRole: "COMPANY_ADMIN",
      permissions: ["users.manage"],
      isPlatformAdmin: false,
      accessToken: testAccessToken(),
    };
    setAuthSession(authState.session);
    api.getMyUserProfile.mockResolvedValue({
      linked: false,
      user_id: "admin-1",
      preferred_name: "Pat Admin",
      legal_first_name: "Pat",
      legal_last_name: "",
      status: "ACTIVE",
      work_email: "admin@example.com",
      can_edit: true,
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Profile />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(/still edit and save/i);
    });
    expect(screen.getByLabelText("Legal last name")).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Legal last name"), { target: { value: "Admin" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => {
      expect(api.updateMyUserProfile).toHaveBeenCalled();
    });
  });

  it("falls back to Company when the alias is missing", async () => {
    api.listMemberships.mockResolvedValue([
      {
        tenant_id: "tenant-1",
        tenant_slug: "gft",
        tenant_name: "",
        role: "CON",
        status: "ACTIVE",
      },
    ]);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Profile />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(
      () => {
        expect(screen.getByRole("heading", { name: "Personal" })).toBeVisible();
      },
      { timeout: 5000 },
    );
    expect(screen.getAllByText("Company").length).toBeGreaterThan(0);
    expect(screen.queryByText("GFT")).not.toBeInTheDocument();
  });
});
