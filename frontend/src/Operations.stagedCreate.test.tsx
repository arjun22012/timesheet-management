import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as api from "./api";
import { AuthProvider } from "./auth";
import { clearAuthSession, setAuthSession } from "./authSession";
import { ClientsPage, ImplementationsPage, VendorsPage } from "./Operations";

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
    listImplementations: vi.fn().mockResolvedValue([]),
    createImplementation: vi.fn().mockResolvedValue({
      id: "i1",
      code: "IMPL1",
      name: "Core rollout",
      status: "PLANNED",
      technology_stack: [],
      client_id: null,
    }),
    updateImplementation: vi.fn(),
    deleteImplementation: vi.fn(),
    listVendors: vi.fn().mockResolvedValue([]),
    createVendor: vi.fn().mockResolvedValue({
      id: "v1",
      code: "VND1",
      legal_name: "Vendor LLC",
      status: "ACTIVE",
    }),
    updateVendor: vi.fn(),
    deleteVendor: vi.fn(),
  };
});

function renderPage(page: "clients" | "implementations" | "vendors") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <AuthProvider>
          {page === "clients" ? (
            <ClientsPage />
          ) : page === "vendors" ? (
            <VendorsPage />
          ) : (
            <ImplementationsPage />
          )}
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function renderClients() {
  return renderPage("clients");
}

describe("Operations Phase C staged create", () => {
  beforeEach(() => {
    clearAuthSession();
    vi.mocked(api.createClient).mockClear();
    vi.mocked(api.createImplementation).mockClear();
    vi.mocked(api.createVendor).mockClear();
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

  it("requires address, leaves client contact optional, defaults country to US, and leaves samples blank", async () => {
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
    expect(screen.getByText("Primary contact phone (optional)")).toBeVisible();
    expect(screen.getByLabelText("Primary contact phone country")).toHaveValue("US");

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
    expect(payload.industry).toBe("");
    expect(payload.primary_contact_name).toBe("");
    expect(payload.primary_contact_email).toBe("");
    expect(payload.primary_contact_phone).toBe("");
    expect(screen.queryByPlaceholderText("Defaults to legal name")).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("XX-XXXXXXX")).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("+12025550100")).not.toBeInTheDocument();
  });

  it("shows a field rule on focus and a warning after an invalid client value", async () => {
    renderClients();
    fireEvent.click(await screen.findByRole("button", { name: /Add client/i }));
    const legalName = await screen.findByTestId("client-legal-name");
    fireEvent.focus(legalName);
    expect(screen.getByText("Legal name is required.")).toBeVisible();
    fireEvent.change(legalName, { target: { value: "A" } });
    fireEvent.blur(legalName);
    expect(await screen.findByRole("alert")).toBeVisible();
  });

  it("requires implementation address and contact, defaults country to US, and leaves samples blank", async () => {
    renderPage("implementations");
    const addImplementation = await screen.findByRole("button", { name: /Add implementation/i });
    fireEvent.click(addImplementation);

    await waitFor(() => {
      expect(screen.getByTestId("impl-code")).toBeVisible();
    });
    expect(screen.getByTestId("impl-address-line1")).toHaveValue("");
    expect(screen.getByTestId("impl-city")).toHaveValue("");
    expect(screen.getByTestId("impl-region")).toHaveValue("");
    expect(screen.getByTestId("impl-postal-code")).toHaveValue("");
    expect(screen.getByTestId("impl-country")).toHaveValue("US");
    expect(screen.getByTestId("impl-primary-name")).toHaveValue("");
    expect(screen.getByTestId("impl-primary-email")).toHaveValue("");
    expect(screen.getByTestId("impl-primary-phone")).toHaveValue("");
    expect(screen.getByDisplayValue("America/New_York")).toBeVisible();
    expect(screen.queryByDisplayValue("Draft — enrich later")).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue("TBD")).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue("CLOUD")).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue("INTERNAL")).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("impl-code"), { target: { value: "IMPL1" } });
    fireEvent.change(screen.getByTestId("impl-name"), { target: { value: "Core rollout" } });
    fireEvent.click(screen.getByTestId("impl-submit"));

    await waitFor(() => {
      expect(
        screen.getByText(/Fix the highlighted fields before saving the implementation/i),
      ).toBeVisible();
    });
    expect(api.createImplementation).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("impl-address-line1"), {
      target: { value: "10 Market Street" },
    });
    fireEvent.change(screen.getByTestId("impl-city"), { target: { value: "Austin" } });
    fireEvent.change(screen.getByTestId("impl-region"), { target: { value: "TX" } });
    fireEvent.change(screen.getByTestId("impl-postal-code"), { target: { value: "78701" } });
    fireEvent.change(screen.getByTestId("impl-primary-name"), { target: { value: "Jamie Ops" } });
    fireEvent.change(screen.getByTestId("impl-primary-email"), {
      target: { value: "jamie@example.com" },
    });
    fireEvent.change(screen.getByTestId("impl-primary-phone"), {
      target: { value: "+15125550100" },
    });
    fireEvent.click(screen.getByTestId("impl-submit"));

    await waitFor(() => {
      expect(api.createImplementation).toHaveBeenCalled();
    });
    const payload = vi.mocked(api.createImplementation).mock.calls[0][0] as Record<string, unknown>;
    expect(payload.code).toBe("IMPL1");
    expect(payload.name).toBe("Core rollout");
    expect(payload.client_id).toBeNull();
    expect(payload.country).toBe("US");
    expect(payload.city).toBe("Austin");
    expect(payload.region).toBe("TX");
    expect(payload.postal_code).toBe("78701");
    expect(payload.description).toBe("");
    expect(payload.hosting_model).toBe("");
    expect(payload.data_classification).toBe("");
    expect(payload.technology_stack).toEqual([]);
  });

  it("hides vendor technical, support, and contract dates and keeps USA phone country", async () => {
    renderPage("vendors");
    fireEvent.click(await screen.findByRole("button", { name: /Add vendor/i }));
    expect(await screen.findByTestId("vendor-code")).toBeVisible();
    expect(screen.getByText(/More details \(address\)/i)).toBeVisible();
    expect(screen.getByRole("heading", { name: "Vendor manager" })).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Vendor contact and point of contact" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Vendor accounts and point of contact" }),
    ).toBeVisible();
    expect(screen.getByLabelText("Vendor manager name *")).toBeVisible();
    expect(screen.getByTestId("vendor-type")).toHaveValue("");
    expect(screen.queryByText(/Technical contact/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Support timezone/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Support hours/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Support email/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Support phone/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Support portal/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Contract start/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Contract end/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Point of contact phone country")).toHaveValue("US");

    fireEvent.change(screen.getByTestId("vendor-code"), { target: { value: "VND1" } });
    fireEvent.change(screen.getByTestId("vendor-type"), { target: { value: "Prime vendor" } });
    fireEvent.change(screen.getByTestId("vendor-legal-name"), { target: { value: "Vendor LLC" } });
    fireEvent.change(screen.getByTestId("vendor-address-line1"), {
      target: { value: "10 Market Street" },
    });
    fireEvent.change(screen.getByTestId("vendor-city"), { target: { value: "Austin" } });
    fireEvent.change(screen.getByTestId("vendor-region"), { target: { value: "TX" } });
    fireEvent.change(screen.getByTestId("vendor-postal-code"), { target: { value: "78701" } });
    fireEvent.change(screen.getByTestId("vendor-primary-name"), { target: { value: "Alex Vendor" } });
    fireEvent.change(screen.getByTestId("vendor-primary-email"), {
      target: { value: "alex@example.com" },
    });
    fireEvent.change(screen.getByTestId("vendor-primary-phone"), {
      target: { value: "5125550100" },
    });
    fireEvent.change(screen.getByTestId("vendor-accounts-name"), { target: { value: "Casey Accounts" } });
    fireEvent.change(screen.getByTestId("vendor-accounts-email"), {
      target: { value: "casey@example.com" },
    });
    fireEvent.change(screen.getByTestId("vendor-accounts-phone"), {
      target: { value: "5125550199" },
    });
    fireEvent.click(screen.getByTestId("vendor-submit"));

    await waitFor(() => {
      expect(api.createVendor).toHaveBeenCalled();
    });
    const payload = vi.mocked(api.createVendor).mock.calls[0][0] as Record<string, unknown>;
    expect(payload.primary_contact_phone).toBe("+15125550100");
    expect(payload.vendor_type).toBe("Prime vendor");
    expect(payload.accounts_contact_phone).toBe("+15125550199");
    expect(payload).not.toHaveProperty("technical_contact_name");
    expect(payload).not.toHaveProperty("support_email");
    expect(payload).not.toHaveProperty("contract_start_date");
    expect(payload).not.toHaveProperty("contract_end_date");
  });

  it("requires accounts contact and a vendor type before create", async () => {
    renderPage("vendors");
    fireEvent.click(await screen.findByRole("button", { name: /Add vendor/i }));
    fireEvent.change(await screen.findByTestId("vendor-code"), { target: { value: "VND2" } });
    fireEvent.change(screen.getByTestId("vendor-legal-name"), { target: { value: "Vendor LLC" } });
    fireEvent.change(screen.getByTestId("vendor-address-line1"), {
      target: { value: "10 Market Street" },
    });
    fireEvent.change(screen.getByTestId("vendor-city"), { target: { value: "Austin" } });
    fireEvent.change(screen.getByTestId("vendor-region"), { target: { value: "TX" } });
    fireEvent.change(screen.getByTestId("vendor-postal-code"), { target: { value: "78701" } });
    fireEvent.change(screen.getByTestId("vendor-primary-name"), { target: { value: "Alex Vendor" } });
    fireEvent.change(screen.getByTestId("vendor-primary-email"), {
      target: { value: "alex@example.com" },
    });
    fireEvent.change(screen.getByTestId("vendor-primary-phone"), {
      target: { value: "5125550100" },
    });
    fireEvent.click(screen.getByTestId("vendor-submit"));
    expect(await screen.findByText("Choose Prime vendor or Sub vendor")).toBeVisible();
    expect(api.createVendor).not.toHaveBeenCalled();
  });

  it("keeps an old vendor type on the list and requires a new type before save", async () => {
    vi.mocked(api.listVendors).mockResolvedValue([
      {
        id: "v-old",
        client_id: null,
        implementation_id: null,
        code: "OLD1",
        legal_name: "Legacy Vendor",
        vendor_type: "SaaS Provider",
        status: "ACTIVE",
        technology_products: [],
        address_line1: "10 Market Street",
        city: "Austin",
        region: "TX",
        postal_code: "78701",
        country: "US",
        primary_contact_name: "Alex Vendor",
        primary_contact_email: "alex@example.com",
        primary_contact_phone: "+15125550100",
      },
    ]);
    renderPage("vendors");
    expect(await screen.findByText("SaaS Provider")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Edit/i }));
    expect(await screen.findByText(/Current type: SaaS Provider/i)).toBeVisible();
    expect(screen.getByTestId("vendor-type")).toHaveValue("");
    fireEvent.click(screen.getByTestId("vendor-submit"));
    expect(await screen.findByText("Choose Prime vendor or Sub vendor")).toBeVisible();
    expect(api.updateVendor).not.toHaveBeenCalled();
  });
});
