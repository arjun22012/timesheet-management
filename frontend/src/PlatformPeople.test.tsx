import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import type { InhouseStudent } from "./api";
import { AuthProvider } from "./auth";
import { clearAuthSession, setAuthSession, type AuthSession } from "./authSession";

const api = vi.hoisted(() => ({
  listPlatformTenants: vi.fn(),
  listPlatformCompanyRoles: vi.fn(),
  invitePlatformUser: vi.fn(),
  listPlatformInhouseStudents: vi.fn(),
  getPlatformInhouseStudent: vi.fn(),
  getPlatformExcelTemplate: vi.fn(),
  getPlatformPersonProfile: vi.fn(),
  updatePlatformPersonProfile: vi.fn(),
  listVaultDocuments: vi.fn(),
  listMemberships: vi.fn(),
}));

vi.mock("./api", async () => ({
  ...(await vi.importActual<typeof import("./api")>("./api")),
  ...api,
}));

function signIn(overrides: Partial<AuthSession> = {}) {
  const payload = btoa(
    JSON.stringify({ email: "admin@gftconnect.com", exp: Math.floor(Date.now() / 1000) + 3600 }),
  );
  setAuthSession({
    email: "admin@gftconnect.com",
    displayName: "GFT Connect Super Admin",
    persona: "platform_admin",
    tenantSlug: null,
    membershipRole: null,
    permissions: [],
    isPlatformAdmin: true,
    accessToken: `${payload}.testdsig`,
    ...overrides,
  });
}

function open(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const company = (id: string, name: string, status = "ACTIVE") => ({
  id,
  slug: id,
  legal_name: name,
  display_name: name,
  ein: "12-3456789",
  status,
});

const role = (code: string, display_name: string) => ({
  id: code,
  code,
  display_name,
  description: null,
  permissions: [],
  is_system: code === "COMPANY_ADMIN",
  is_active: true,
});

const stu = {
  membership_id: "mem-stu",
  tenant_name: "Example Ltd",
  display_name: "Stu Dent",
  email: "stu@example.com",
  status: "ACTIVE",
  workforce_type: "STUDENT",
  timesheets: [
    {
      id: "sheet-stu",
      period_start: "12/14/2026",
      period_end: "12/20/2026",
      original_filename: "stu.xlsx",
      scanned_rows: [{ date: "12/14/2026", hours: "8", notes: "Study" }],
    },
  ],
} as unknown as InhouseStudent;

const ina = {
  membership_id: "mem-ina",
  tenant_name: "Example Ltd",
  display_name: "Ina House",
  email: "ina@example.com",
  status: "ACTIVE",
  workforce_type: "INHOUSE",
  timesheets: [
    {
      id: "sheet-1",
      period_start: "12/14/2026",
      period_end: "12/20/2026",
      original_filename: "ina.xlsx",
      scanned_rows: [{ date: "12/14/2026", hours: "8", notes: "Payroll" }],
    },
  ],
} as unknown as InhouseStudent;

describe("superadmin people pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearAuthSession();
    signIn();
    api.listPlatformTenants.mockResolvedValue([company("one", "Example Ltd")]);
    api.listPlatformCompanyRoles.mockResolvedValue([
      role("COMPANY_ADMIN", "Company admin"),
      role("CON", "Consultant"),
    ]);
    api.listPlatformInhouseStudents.mockResolvedValue([ina, stu]);
    api.getPlatformInhouseStudent.mockResolvedValue(ina);
    api.getPlatformExcelTemplate.mockResolvedValue(null);
    api.listMemberships.mockResolvedValue([]);
    api.listVaultDocuments.mockResolvedValue([]);
    api.getPlatformPersonProfile.mockResolvedValue({
      linked: false,
      user_id: "user-ina",
      preferred_name: "Ina",
      legal_first_name: "Ina",
      legal_last_name: "House",
      status: "ACTIVE",
      work_email: "ina@example.com",
      can_edit: true,
    });
  });

  it.each(["INHOUSE", "STUDENT", "CLIENT"])("invites a %s user and shows the type", async (type) => {
    api.invitePlatformUser.mockResolvedValue({
      membership_id: "mem-new",
      email: "new@example.com",
      role_code: "CON",
      status: "ACTIVE",
      workforce_type: type,
    });
    open("/platform/invite");
    await waitFor(() => expect(screen.getByLabelText("Role")).toHaveValue("CON"));
    expect(screen.getByLabelText("Company")).toHaveValue("one");
    const select = screen.getByLabelText("Type");
    expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Inhouse",
      "Student",
      "Client",
    ]);
    fireEvent.change(select, { target: { value: type } });
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "New Person" } });
    fireEvent.change(screen.getByLabelText("Corporate email"), {
      target: { value: "new@example.com" },
    });
    fireEvent.click(screen.getByLabelText("Set a password"));
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "ValidPass-123!" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    await waitFor(() =>
      expect(api.invitePlatformUser).toHaveBeenCalledWith("one", {
        email: "new@example.com",
        display_name: "New Person",
        role: "CON",
        password: "ValidPass-123!",
        workforce_type: type,
      }),
    );
    const label = type.charAt(0) + type.slice(1).toLowerCase();
    expect(await screen.findByRole("status")).toHaveTextContent(`Type: ${label}.`);
    expect(screen.queryByRole("link", { name: "Open details" }) !== null).toBe(type !== "CLIENT");
  });

  it("asks for the company when there are several and hides Type for admins", async () => {
    api.listPlatformTenants.mockResolvedValue([
      company("one", "Example Ltd"),
      company("two", "Second Ltd"),
      company("three", "Paused Ltd", "SUSPENDED"),
    ]);
    open("/platform/invite");
    await screen.findByRole("option", { name: "Second Ltd" });
    expect(screen.queryByRole("option", { name: "Paused Ltd" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Company")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Send invitation" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Company"), { target: { value: "two" } });
    await waitFor(() => expect(screen.getByLabelText("Role")).toHaveValue("CON"));
    expect(api.listPlatformCompanyRoles).toHaveBeenCalledWith("two");
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "COMPANY_ADMIN" } });
    expect(screen.queryByLabelText("Type")).not.toBeInTheDocument();
  });

  it("applies the existing password rules", async () => {
    open("/platform/invite");
    await waitFor(() => expect(screen.getByLabelText("Role")).toHaveValue("CON"));
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "New Person" } });
    fireEvent.change(screen.getByLabelText("Corporate email"), {
      target: { value: "new@example.com" },
    });
    fireEvent.click(screen.getByLabelText("Set a password"));
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Pass12!!" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("at least three numbers");
    expect(api.invitePlatformUser).not.toHaveBeenCalled();
  });

  it("lists students only, with a link to their details, without timesheets or the template", async () => {
    open("/platform/inhouse-students");
    expect(await screen.findByRole("link", { name: "Stu Dent" })).toHaveAttribute(
      "href",
      "/platform/inhouse-students/mem-stu",
    );
    expect(screen.queryByRole("link", { name: "Ina House" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /timesheets for/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Upload template" })).not.toBeInTheDocument();
  });

  it("opens a person like a consultant profile using the platform routes", async () => {
    open("/platform/inhouse-students/mem-ina");
    expect(await screen.findByRole("heading", { name: "Personal" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Ina House" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Edit" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Add document" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Document vault" })).toBeVisible();
    expect(screen.getByText("Inhouse")).toBeVisible();
    expect(screen.queryByText("Payroll")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View timesheets" })).toHaveAttribute(
      "href",
      "/platform/timesheets?person=mem-ina",
    );
    expect(api.getPlatformPersonProfile).toHaveBeenCalledWith("mem-ina");
    expect(api.listVaultDocuments).toHaveBeenCalledWith("mem-ina", true);
  });

  it("links to Register company when there is no company", async () => {
    api.listPlatformTenants.mockResolvedValue([]);
    open("/platform/invite");
    expect(await screen.findByRole("link", { name: "Register a company" })).toHaveAttribute(
      "href",
      "/platform/companies?new=1",
    );
  });

  it("says what to do next with no people and no template", async () => {
    api.listPlatformInhouseStudents.mockResolvedValue([]);
    open("/platform/timesheets");
    expect(await screen.findByRole("link", { name: "Invite a user" })).toHaveAttribute(
      "href",
      "/platform/invite",
    );
    expect(await screen.findByText(/No template uploaded yet/)).toBeVisible();
  });

  it.each(["/platform/invite", "/platform/inhouse-students/mem-ina", "/platform/timesheets"])(
    "keeps a company admin out of %s",
    async (path) => {
      signIn({
        persona: "company_admin",
        tenantSlug: "one",
        membershipRole: "COMPANY_ADMIN",
        permissions: ["users.manage"],
        isPlatformAdmin: false,
      });
      open(path);
      await screen.findByRole("navigation", { name: "Primary navigation" });
      expect(api.listPlatformTenants).not.toHaveBeenCalled();
      expect(api.getPlatformInhouseStudent).not.toHaveBeenCalled();
      expect(api.listPlatformInhouseStudents).not.toHaveBeenCalled();
    },
  );
});
