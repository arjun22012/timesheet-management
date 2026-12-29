import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { StaffInviteResult, StaffMember, TenantRole } from "./api";
import type { AuthSession } from "./authSession";
import { grantableRoleOptions, HIDDEN_ROLES_NOTE, invitationNotice } from "./roleAccess";
import { Staff } from "./Staff";

const session: AuthSession = {
  email: "people.lead@example.com",
  displayName: "People Lead",
  persona: "company_staff",
  tenantSlug: "example",
  membershipRole: "PEOPLE_LEAD",
  permissions: ["users.manage"],
  isPlatformAdmin: false,
  accessToken: "token",
} as AuthSession;

vi.mock("./auth", () => ({ useAuth: () => ({ session, logout: vi.fn() }) }));

const api = vi.hoisted(() => ({
  listStaff: vi.fn(),
  listTenantRoles: vi.fn(),
  listPermissionCatalog: vi.fn(),
  inviteStaff: vi.fn(),
}));

vi.mock("./api", async () => ({
  ...(await vi.importActual<typeof import("./api")>("./api")),
  ...api,
}));

const ADMIN_NOTE = "Only a Company Admin can give or change the Company Admin role.";
const PERSON_NOTE = "Only a Company Admin can change a Company Admin.";

function role(code: string, name: string, extra: Partial<TenantRole> = {}): TenantRole {
  return {
    id: `role-${code}`,
    code,
    display_name: name,
    description: null,
    permissions: ["company.read"],
    is_system: false,
    is_elevated: false,
    is_active: true,
    assignment_count: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...extra,
  };
}

const ROLES = [
  role("COMPANY_ADMIN", "Company Administrator", {
    is_elevated: true,
    can_grant: false,
    grant_note: ADMIN_NOTE,
  }),
  role("PAYROLL", "Payroll", { can_grant: false, grant_note: "Your role can't give Payroll." }),
  role("READER", "Reader", { can_grant: true }),
];

function member(name: string, extra: Partial<StaffMember>): StaffMember {
  return {
    membership_id: `mem-${name}`,
    email: `${name}@example.com`,
    display_name: name,
    role: "READER",
    role_code: "READER",
    role_label: "Reader",
    status: "ACTIVE",
    invited_at: "2026-01-01T00:00:00Z",
    accepted_at: null,
    ...extra,
  };
}

function invited(extra: Partial<StaffInviteResult>): StaffInviteResult {
  return {
    membership_id: "mem-new",
    email: "new@example.com",
    role: "READER",
    role_code: "READER",
    role_label: "Reader",
    status: "INVITED",
    invitation_preview: null,
    invite_url: null,
    email_sent: true,
    ...extra,
  };
}

function open(tile: string) {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <Staff />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("listitem", { name: tile }));
}

describe("what someone who isn't a Company Admin may hand out", () => {
  beforeEach(() => {
    api.listTenantRoles.mockResolvedValue(ROLES);
    api.listPermissionCatalog.mockResolvedValue([
      { code: "company.read", category: "Company", label: "View company", can_grant: true },
      { code: "payroll.manage", category: "Payroll", label: "Run payroll", can_grant: false },
    ]);
    api.listStaff.mockResolvedValue([
      member("boss", { can_manage: false, can_resend: false, manage_note: PERSON_NOTE }),
      member("waiting-boss", {
        status: "INVITED",
        can_manage: false,
        can_resend: false,
        manage_note: PERSON_NOTE,
      }),
      member("payroll-clerk", { role: "PAYROLL", role_code: "PAYROLL", can_manage: true }),
      member("new-reader", { status: "INVITED", can_manage: true, can_resend: true }),
    ]);
    api.inviteStaff.mockReset();
  });

  it("lists only roles they may give when inviting, and says why", async () => {
    open("Invite user");
    expect(await screen.findByRole("option", { name: /^Reader/ })).toBeVisible();
    expect(screen.queryByRole("option", { name: /Company Administrator/ })).toBeNull();
    expect(screen.queryByRole("option", { name: /Payroll/ })).toBeNull();
    expect(screen.getByText(HIDDEN_ROLES_NOTE)).toBeVisible();
  });

  it("hides Edit and Resend for people they can't change, and says why", async () => {
    open("Company directory");
    const boss = (await screen.findByText("boss")).closest("tr")!;
    expect(within(boss).queryByRole("button", { name: "Edit" })).toBeNull();
    expect(within(boss).getByText(PERSON_NOTE)).toBeVisible();
    const waiting = screen.getByText("waiting-boss").closest("tr")!;
    expect(within(waiting).queryByRole("button", { name: "Resend" })).toBeNull();
    const reader = screen.getByText("new-reader").closest("tr")!;
    expect(within(reader).getByRole("button", { name: "Edit" })).toBeVisible();
    expect(within(reader).getByRole("button", { name: "Resend" })).toBeVisible();
  });

  it("keeps the person's current role selected when editing", async () => {
    open("Company directory");
    const clerk = (await screen.findByText("payroll-clerk")).closest("tr")!;
    fireEvent.click(within(clerk).getByRole("button", { name: "Edit" }));
    expect(await screen.findByLabelText("Role")).toHaveValue("PAYROLL");
    expect(screen.queryByRole("option", { name: /Company Administrator/ })).toBeNull();
  });

  it("locks roles and permissions beyond their own in the matrix", async () => {
    open("Role permissions");
    expect(await screen.findByLabelText("Display name for PAYROLL")).toBeDisabled();
    expect(screen.getByText("Your role can't give Payroll.")).toBeVisible();
    expect(screen.getByLabelText("Payroll: View company")).toBeDisabled();
    expect(screen.getByLabelText("Reader: View company")).toBeEnabled();
    expect(screen.getByLabelText("Reader: Run payroll")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "+ Add role" }));
    expect(screen.getByLabelText("New role: View company")).toBeEnabled();
    expect(screen.getByLabelText("New role: Run payroll")).toBeDisabled();
  });

  it("explains a link that goes only to the person's own email", async () => {
    api.inviteStaff.mockResolvedValue(invited({ link_by_email_only: true, email_sent: false }));
    open("Invite user");
    await screen.findByRole("option", { name: /^Reader/ });
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "New Person" } });
    fireEvent.change(screen.getByLabelText("Corporate email"), {
      target: { value: "new@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    expect(await screen.findByText(/the link goes only to their email/)).toBeVisible();
    expect(screen.queryByText(/Share the enrollment link/)).toBeNull();
    expect(screen.queryByText("Enrollment link")).toBeNull();
  });
});

describe("older server answers without the new fields", () => {
  it("keeps every active role and the usual messages", () => {
    const roles = [role("COMPANY_ADMIN", "Company Administrator"), role("READER", "Reader")];
    expect(grantableRoleOptions(roles).map((option) => option.value)).toEqual([
      "COMPANY_ADMIN",
      "READER",
    ]);
    expect(invitationNotice(invited({}))).toBe("Invitation sent to new@example.com.");
    expect(invitationNotice(invited({ email_sent: false }), true)).toMatch(
      /Share the enrollment link below/,
    );
  });
});
