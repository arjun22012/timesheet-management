import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthSession } from "./authSession";
import { Staff } from "./Staff";

const authState = vi.hoisted(() => ({
  session: null as AuthSession | null,
}));

vi.mock("./auth", () => ({
  useAuth: () => ({ session: authState.session, logout: vi.fn() }),
}));

const api = vi.hoisted(() => ({
  listStaff: vi.fn(),
  listTenantRoles: vi.fn(),
  listPermissionCatalog: vi.fn(),
  inviteStaff: vi.fn(),
  resendStaffInvite: vi.fn(),
  updateStaffMember: vi.fn(),
  createTenantRole: vi.fn(),
  updateTenantRole: vi.fn(),
  deleteTenantRole: vi.fn(),
}));

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    ...api,
  };
});

function renderStaff() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <Staff />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Invite user dialog", () => {
  beforeEach(() => {
    authState.session = {
      email: "admin@example.com",
      displayName: "Company Admin",
      persona: "company_admin",
      tenantSlug: "example",
      membershipRole: "COMPANY_ADMIN",
      permissions: ["users.manage"],
      isPlatformAdmin: false,
      accessToken: "token",
    };
    api.listTenantRoles.mockResolvedValue([
      {
        id: "role-con",
        code: "CON",
        display_name: "Consultant",
        description: null,
        permissions: ["timesheets.fill", "timesheets.read", "company.read", "notifications.read"],
        is_system: false,
        is_elevated: false,
        is_active: true,
        assignment_count: 0,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ]);
    api.listStaff.mockResolvedValue([]);
    api.listPermissionCatalog.mockResolvedValue([]);
    api.inviteStaff.mockReset();
  });

  it("shows password and invitation choices without a created-role line", async () => {
    renderStaff();
    fireEvent.click(screen.getByRole("listitem", { name: "Invite user" }));
    expect(await screen.findByRole("heading", { name: "Invite user" })).toBeVisible();
    expect(screen.queryByText(/Created role /i)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Full name")).toBeVisible();
    expect(screen.getByLabelText("Corporate email")).toBeVisible();
    expect(screen.getByLabelText("Role")).toBeVisible();
    expect(await screen.findByLabelText("Type")).toBeVisible();
    expect(screen.getByRole("option", { name: "Inhouse" })).toBeVisible();
    expect(screen.getByRole("option", { name: "Student" })).toBeVisible();
    expect(screen.getByRole("option", { name: "Client" })).toBeVisible();
    expect(screen.getByLabelText("Set a password")).toBeVisible();
    expect(screen.getByLabelText("Send an invitation link")).toBeVisible();
    expect(screen.getByRole("button", { name: "Send invitation" })).toBeVisible();
  });

  it("rejects a weak password before creating the account", async () => {
    renderStaff();
    fireEvent.click(screen.getByRole("listitem", { name: "Invite user" }));
    fireEvent.change(await screen.findByLabelText("Full name"), { target: { value: "Test User" } });
    fireEvent.change(screen.getByLabelText("Corporate email"), {
      target: { value: "test.user@example.com" },
    });
    fireEvent.click(screen.getByLabelText("Set a password"));
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Pass12!!" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Password must include at least three numbers.")).toBeVisible();
    expect(api.inviteStaff).not.toHaveBeenCalled();
  });

  it("keeps the signed-in admin Active when editing their own credential", async () => {
    api.listStaff.mockResolvedValue([
      {
        membership_id: "mem-admin",
        email: "admin@example.com",
        display_name: "Company Admin",
        role: "COMPANY_ADMIN",
        role_code: "COMPANY_ADMIN",
        role_label: "Company Administrator",
        status: "ACTIVE",
        invited_at: "2026-01-01T00:00:00Z",
        accepted_at: "2026-01-01T00:00:00Z",
        permissions: ["users.manage"],
      },
    ]);
    renderStaff();
    fireEvent.click(screen.getByRole("listitem", { name: "Company directory" }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const status = await screen.findByLabelText("Status");
    expect(status).toBeDisabled();
    expect(status).toHaveValue("ACTIVE");
    expect(screen.queryByRole("option", { name: "Invited" })).not.toBeInTheDocument();
  });
});
