import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Profile } from "./Profile";
import type { AuthSession } from "./authSession";

const authState = vi.hoisted(() => ({
  session: null as AuthSession | null,
}));

vi.mock("./auth", () => ({
  useAuth: () => ({ session: authState.session, logout: vi.fn() }),
}));

const api = vi.hoisted(() => ({
  getConsultantProfile: vi.fn(),
}));

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    ...api,
  };
});

describe("Profile", () => {
  beforeEach(() => {
    authState.session = {
      email: "consultant@example.com",
      displayName: "Casey Consultant",
      persona: "employee",
      tenantSlug: "gft",
      membershipRole: "CON",
      permissions: ["timesheets.fill", "timesheets.read"],
      isPlatformAdmin: false,
      accessToken: "test.token",
    };
    api.getConsultantProfile.mockResolvedValue({
      linked: true,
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
    });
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

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Personal" })).toBeVisible();
    });
    expect(screen.getByRole("heading", { name: "Contact" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Mailing address" })).toBeVisible();
    expect(screen.getByText("C200")).toBeVisible();
    expect(screen.getByText("100 Main Street")).toBeVisible();
    expect(screen.queryByText(/Refer a Friend/i)).not.toBeInTheDocument();
  });
});
