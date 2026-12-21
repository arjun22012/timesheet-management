import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as api from "./api";
import { AuthProvider } from "./auth";
import { clearAuthSession, setAuthSession } from "./authSession";
import { ClientsPage } from "./Operations";

function testAccessToken(hoursValid = 12): string {
  const payload = btoa(
    JSON.stringify({
      email: "ops@example.com",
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
    listClients: vi.fn().mockResolvedValue([]),
    createClient: vi.fn().mockResolvedValue({
      id: "c1",
      code: "ACME",
      legal_name: "Acme Corp",
      display_name: "Acme Corp",
      status: "ACTIVE",
    }),
    updateClient: vi.fn(),
    deleteClient: vi.fn(),
  };
});

function renderClients() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <AuthProvider>
          <ClientsPage />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Operations Phase C staged create", () => {
  beforeEach(() => {
    clearAuthSession();
    vi.mocked(api.createClient).mockClear();
    setAuthSession({
      email: "ops@example.com",
      displayName: "Ops",
      persona: "company_admin",
      tenantSlug: "gft",
      membershipRole: "COMPANY_ADMIN",
      permissions: ["operations.clients", "operations.vendors", "operations.implementations"],
      isPlatformAdmin: false,
      accessToken: testAccessToken(),
    });
  });

  it("requires address and contact, defaults country to US, and leaves samples blank", async () => {
    renderClients();
    const addClient = await screen.findByRole("button", { name: /Add client/i });
    fireEvent.click(addClient);

    await waitFor(() => {
      expect(screen.getByTestId("client-code")).toBeVisible();
    });
    expect(screen.getByText(/More details \(address, contacts, EIN\)/i)).toBeVisible();
    expect(screen.getByTestId("client-submit")).toHaveTextContent("Add client");
    expect(screen.queryByText(/^Create client$/i)).not.toBeInTheDocument();
    expect(screen.getByTestId("client-address-line1")).toHaveValue("");
    expect(screen.getByTestId("client-city")).toHaveValue("");
    expect(screen.getByTestId("client-region")).toHaveValue("");
    expect(screen.getByTestId("client-postal-code")).toHaveValue("");
    expect(screen.getByTestId("client-country")).toHaveValue("US");
    expect(screen.getByTestId("client-primary-name")).toHaveValue("");
    expect(screen.getByTestId("client-primary-email")).toHaveValue("");
    expect(screen.getByText("Address line 1 *")).toBeVisible();
    expect(screen.getByText("State *")).toBeVisible();
    expect(screen.getByText("Country *")).toBeVisible();
    expect(screen.getByText("ZIP code *")).toBeVisible();
    expect(screen.getByText("Primary contact phone *")).toBeVisible();

    fireEvent.change(screen.getByTestId("client-code"), { target: { value: "ACME" } });
    fireEvent.change(screen.getByTestId("client-legal-name"), {
      target: { value: "Acme Corp" },
    });
    fireEvent.click(screen.getByTestId("client-submit"));

    await waitFor(() => {
      expect(screen.getByText(/Fix the highlighted fields before saving the client/i)).toBeVisible();
    });
    expect(api.createClient).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("client-address-line1"), {
      target: { value: "10 Market Street" },
    });
    fireEvent.change(screen.getByTestId("client-city"), { target: { value: "Austin" } });
    fireEvent.change(screen.getByTestId("client-region"), { target: { value: "TX" } });
    fireEvent.change(screen.getByTestId("client-postal-code"), { target: { value: "78701" } });
    fireEvent.change(screen.getByTestId("client-primary-name"), { target: { value: "Jamie Ops" } });
    fireEvent.change(screen.getByTestId("client-primary-email"), {
      target: { value: "jamie@example.com" },
    });
    fireEvent.change(screen.getByTestId("client-primary-phone"), {
      target: { value: "+15125550100" },
    });
    fireEvent.click(screen.getByTestId("client-submit"));

    await waitFor(() => {
      expect(api.createClient).toHaveBeenCalled();
    });
    const payload = vi.mocked(api.createClient).mock.calls[0][0] as Record<string, string>;
    expect(payload.code).toBe("ACME");
    expect(payload.legal_name).toBe("Acme Corp");
    expect(payload.display_name).toBe("Acme Corp");
    expect(payload.country).toBe("US");
    expect(payload.city).toBe("Austin");
    expect(payload.region).toBe("TX");
    expect(payload.postal_code).toBe("78701");
    expect(payload.industry).toBe("Professional Services");
  });
});
