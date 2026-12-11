import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Accounts } from "./Accounts";
import * as api from "./api";
import { AuthProvider } from "./auth";
import { clearAuthSession, setAuthSession } from "./authSession";

function testAccessToken(hoursValid = 12): string {
  const payload = btoa(
    JSON.stringify({
      email: "finance@example.com",
      exp: Math.floor(Date.now() / 1000) + hoursValid * 3600,
    }),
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
    listLegalEntities: vi.fn(),
    listEligibleInvoiceSources: vi.fn().mockResolvedValue([]),
    listInvoices: vi.fn().mockResolvedValue([]),
    listPayments: vi.fn().mockResolvedValue([]),
    listProjects: vi.fn().mockResolvedValue([]),
    listTimesheetAssignments: vi.fn().mockResolvedValue([]),
    getPaymentHistory: vi.fn().mockResolvedValue([]),
    getOutstandingBalances: vi.fn().mockResolvedValue([]),
    fetchInvoiceAging: vi.fn().mockResolvedValue({ currency: "USD", buckets: [] }),
  };
});

function renderAccounts() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <AuthProvider>
          <Accounts />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Accounts Phase B bootstrap", () => {
  beforeEach(() => {
    clearAuthSession();
    vi.mocked(api.listLegalEntities).mockReset();
    setAuthSession({
      email: "finance@example.com",
      displayName: "Finance",
      persona: "accounts",
      tenantSlug: "gft",
      membershipRole: "FINANCE_MANAGER",
      permissions: ["accounts.read", "accounts.manage"],
      isPlatformAdmin: false,
      accessToken: testAccessToken(),
    });
  });

  it("shows first-run wizard and locks Calculate when no legal entities", async () => {
    vi.mocked(api.listLegalEntities).mockResolvedValue([]);
    renderAccounts();

    await waitFor(() => {
      expect(screen.getByTestId("billing-bootstrap-wizard")).toBeVisible();
    });
    expect(screen.getByRole("heading", { name: "First-run billing setup" })).toBeVisible();
    expect(screen.getByText("1. Legal entity")).toBeVisible();
    expect(screen.getByLabelText("EIN")).toBeVisible();

    const calculate = screen.getByRole("listitem", { name: "Approved job sheets" });
    expect(calculate).toBeDisabled();
    expect(calculate).toHaveTextContent(/Setup required|Locked/);
  });

  it("unlocks Calculate after legal entities exist", async () => {
    vi.mocked(api.listLegalEntities).mockResolvedValue([
      {
        id: "entity-1",
        code: "US01",
        registered_name: "Demo LLC",
        registration_number: "12-3456789",
        jurisdiction: "US",
        tax_identifier: "12-3456789",
        address_line1: "1 Finance Square",
        city: "New York",
        postal_code: "10001",
        country: "US",
        base_currency: "USD",
        status: "ACTIVE",
      },
    ]);
    renderAccounts();

    await waitFor(() => {
      expect(screen.getByRole("listitem", { name: "Approved job sheets" })).toHaveTextContent(
        "Calculate",
      );
    });
    const calculate = screen.getByRole("listitem", { name: "Approved job sheets" });
    expect(calculate).toBeEnabled();
    expect(calculate).not.toHaveTextContent("Locked");
    expect(screen.queryByTestId("billing-bootstrap-wizard")).not.toBeInTheDocument();
  });
});
