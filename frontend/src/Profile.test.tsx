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
  getStaffUserProfile: vi.fn(),
  updateStaffUserProfile: vi.fn(),
  listMemberships: vi.fn(),
  listVaultDocuments: vi.fn(),
  uploadVaultDocument: vi.fn(),
  fetchVaultDocumentBlob: vi.fn(),
  downloadVaultDocument: vi.fn(),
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

function renderProfile(path = "/profile") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Profile />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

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
    api.listVaultDocuments.mockResolvedValue([]);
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

  it("opens in view mode without breadcrumb or helper line", async () => {
    renderProfile();

    await waitFor(
      () => {
        expect(screen.getByRole("heading", { name: "Personal" })).toBeVisible();
      },
      { timeout: 5000 },
    );
    expect(screen.getByRole("heading", { name: "User profile" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Contact" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Mailing address" })).toBeVisible();
    expect(screen.getByText("C200")).toBeVisible();
    expect(screen.getByText("100 Main Street")).toBeVisible();
    expect(screen.getByText("Company")).toBeVisible();
    expect(screen.getByText("GFT")).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Editable fields can be saved here/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save profile" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit" })).toBeVisible();
    expect(screen.queryByLabelText("Preferred name")).not.toBeInTheDocument();
    expect(screen.queryByText(/Refer a Friend/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/No workforce consultant record is linked/i)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Document vault" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add document" })).not.toBeInTheDocument();
    const details = screen.getByRole("heading", { name: "Personal" });
    const vault = screen.getByRole("heading", { name: "Document vault" });
    expect(details.compareDocumentPosition(vault) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const edit = screen.getByRole("button", { name: "Edit" });
    expect(edit.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("lets an unlinked admin edit after Edit and cancel without saving", async () => {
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
    renderProfile();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Personal" })).toBeVisible();
    });
    expect(screen.queryByText(/No workforce consultant record is linked/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/still edit and save the basic profile/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Legal last name")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Legal last name")).toBeEnabled();
    expect(screen.getByText("Work email")).toBeVisible();
    expect(screen.queryByLabelText("Work email")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Status")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Legal last name"), { target: { value: "Admin" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Legal last name")).not.toBeInTheDocument();
    expect(api.updateMyUserProfile).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Legal last name"), { target: { value: "Admin" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => {
      expect(api.updateMyUserProfile).toHaveBeenCalled();
    });
    expect(screen.getByRole("button", { name: "Add document" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Add document" }));
    expect(screen.getByRole("heading", { name: "Add document" })).toBeVisible();
    expect(screen.getByLabelText("Document type")).toBeVisible();
  });

  it("lets a company admin upload documents and edit details for a person opened from Users", async () => {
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
    api.getStaffUserProfile.mockResolvedValue({
      ...linkedProfile,
      preferred_name: "Avery",
      legal_first_name: "Avery",
      legal_last_name: "Engineer",
      work_email: "avery@example.com",
      can_edit: true,
    });
    renderProfile("/profile?membership=member-1");

    expect(await screen.findByRole("heading", { name: "Personal" })).toBeVisible();
    expect(api.getStaffUserProfile).toHaveBeenCalledWith("member-1");
    expect(api.listVaultDocuments).toHaveBeenCalledWith("member-1", false);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Legal last name")).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Add document" }));
    expect(screen.getByRole("heading", { name: "Add document" })).toBeVisible();
    expect(screen.getByLabelText("Document type")).toBeVisible();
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
    renderProfile();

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
