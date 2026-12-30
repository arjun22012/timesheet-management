import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Home } from "./Home";
import type { AuthSession } from "./authSession";

const authState = vi.hoisted(() => ({
  session: null as AuthSession | null,
}));

vi.mock("./auth", () => ({
  useAuth: () => ({ session: authState.session, logout: vi.fn() }),
}));

const api = vi.hoisted(() => ({
  fetchWorkspaceDashboard: vi.fn(),
  getTimesheetDashboard: vi.fn(),
  listTimesheetSetups: vi.fn(),
  listTimesheetPolicies: vi.fn(),
  listInboxNotifications: vi.fn(),
  listTimesheets: vi.fn(),
  listWorkers: vi.fn(),
  listInvoices: vi.fn(),
  listStaff: vi.fn(),
}));

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    ...api,
  };
});

const CON_PERMISSIONS = [
  "company.read",
  "notifications.read",
  "timesheets.fill",
  "timesheets.read",
];

const ACC_PERMISSIONS = [
  "accounts.manage",
  "accounts.read",
  "company.read",
  "notifications.read",
  "operations.clients",
  "operations.implementations",
  "operations.mapping",
  "operations.vendors",
  "timesheets.approve",
  "timesheets.manage",
  "timesheets.read",
  "workforce.documents",
  "workforce.manage",
  "workforce.read",
];

function session(
  role: string,
  persona: AuthSession["persona"],
  permissions: string[] = [],
): AuthSession {
  return {
    email: `${role.toLowerCase()}@example.com`,
    displayName: role,
    persona,
    tenantSlug: "gft",
    membershipRole: role,
    permissions,
    isPlatformAdmin: false,
    accessToken: "test.token",
  };
}

function renderHome() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Home />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("role-based Home overviews", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchWorkspaceDashboard.mockResolvedValue({
      tenant_slug: "gft",
      tenant_name: "GFT",
      role: "COMPANY_ADMIN",
      unread_notifications: 2,
      pending_timesheets: 1,
      review_queue: 0,
      active_timesheet_setups: 1,
      documents_expiring_30: 0,
      documents_expiring_90: 0,
      invoice_aging: [],
      quick_links: [],
    });
    api.getTimesheetDashboard.mockResolvedValue({
      active_setups: [{ id: "setup-1" }],
      pending_timesheets: [],
      review_queue: [],
    });
    api.listTimesheetSetups.mockResolvedValue([]);
    api.listTimesheetPolicies.mockResolvedValue([]);
    api.listInboxNotifications.mockResolvedValue([]);
    api.listTimesheets.mockResolvedValue([]);
    api.listWorkers.mockResolvedValue([
      { id: "w1", status: "ACTIVE", employee_number: "1", legal_first_name: "A", legal_last_name: "B", preferred_name: null, work_email: "a@example.com", technology_skills: [], university: null },
    ]);
    api.listInvoices.mockResolvedValue([]);
    api.listStaff.mockResolvedValue([
      { membership_id: "m1", email: "admin@example.com", display_name: "Admin", role: "COMPANY_ADMIN", role_code: "COMPANY_ADMIN", role_label: "Company Administrator", status: "ACTIVE", invited_at: "2026-01-01T00:00:00Z", accepted_at: "2026-01-01T00:00:00Z" },
    ]);
  });

  it("shows a consultant timesheet overview without menu cards", async () => {
    authState.session = session("CON", "employee", CON_PERMISSIONS);
    api.getTimesheetDashboard.mockResolvedValue({
      active_setups: [{ id: "setup-1" }],
      pending_timesheets: [
        {
          id: "sheet-1",
          setup_id: "setup-1",
          worker_id: "worker-1",
          period_start: "2026-12-21",
          period_end: "2026-12-27",
          status: "REJECTED",
          current_version_id: "ver-1",
          etag: 1,
          updated_at: "2026-12-21T00:00:00Z",
        },
      ],
      review_queue: [],
    });
    renderHome();

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/rejected/i);
    });
    expect(screen.getByRole("heading", { name: /Welcome CON/ })).toBeVisible();
    expect(screen.getByText("Timesheet overview for your assigned work.")).toBeVisible();
    expect(screen.getByText("Pending timesheets")).toBeVisible();
    expect(screen.getByText("Rejected timesheets")).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Home menus" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Users/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Employees/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Workforce")).not.toBeInTheDocument();
    expect(screen.queryByText(/Refer a Friend/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Vacation Request/i)).not.toBeInTheDocument();
    expect(api.listWorkers).not.toHaveBeenCalled();
    expect(api.listInvoices).not.toHaveBeenCalled();
  });

  it("shows company admin progress without menu shortcuts", async () => {
    authState.session = session("COMPANY_ADMIN", "company_admin");
    renderHome();

    await waitFor(() => {
      expect(screen.getByText("Workforce")).toBeVisible();
    });
    expect(screen.getByText("Open timesheets")).toBeVisible();
    expect(screen.getByText("Users")).toBeVisible();
    expect(screen.getByText("Company progress across timesheets, workforce, and operations.")).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Home menus" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Users" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Employees" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "View All" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Documents expiring/ })).toHaveAttribute(
      "href",
      "/workforce",
    );
  });

  it("keeps Documents expiring on Home and sends docs-only roles to Profile", async () => {
    authState.session = session("DOCS_ONLY", "company_admin", [
      "documents.read",
      "documents.upload",
      "documents.governance",
      "notifications.read",
    ]);
    api.fetchWorkspaceDashboard.mockResolvedValue({
      tenant_slug: "gft",
      tenant_name: "GFT",
      role: "DOCS_ONLY",
      unread_notifications: 0,
      pending_timesheets: 0,
      review_queue: 0,
      active_timesheet_setups: 0,
      documents_expiring_30: 2,
      documents_expiring_90: 2,
      invoice_aging: [],
      quick_links: [],
    });
    renderHome();
    const card = await screen.findByRole("link", { name: /Documents expiring/ });
    expect(card).toHaveAttribute("href", "/profile");
    await waitFor(() => expect(card).toHaveTextContent("2"));
  });

  it("shows operations manager progress without Users", async () => {
    authState.session = session("OPERATIONS_MANAGER", "company_admin");
    renderHome();

    await waitFor(() => {
      expect(screen.getByText("Workforce")).toBeVisible();
    });
    expect(screen.getByText("Open timesheets")).toBeVisible();
    expect(screen.queryByText("Users")).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Home menus" })).not.toBeInTheDocument();
  });

  it("shows accountant invoices, timesheets, and alerts", async () => {
    authState.session = session("ACC", "company_admin", ACC_PERMISSIONS);
    renderHome();

    await waitFor(() => {
      expect(screen.getByText("Outstanding invoices")).toBeVisible();
    });
    expect(screen.getByText("Open timesheets")).toBeVisible();
    expect(screen.getByText("Unread alerts")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Invoices" })).toBeVisible();
    expect(screen.queryByText("Users")).not.toBeInTheDocument();
    expect(screen.queryByText("Workforce")).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Home menus" })).not.toBeInTheDocument();
  });

  it("keeps super admin off tenant Home overviews", () => {
    authState.session = {
      email: "admin@platform.local",
      displayName: "Platform Admin",
      persona: "platform_admin",
      tenantSlug: null,
      membershipRole: null,
      permissions: [],
      isPlatformAdmin: true,
      accessToken: "test.token",
    };
    renderHome();
    expect(screen.getByRole("link", { name: "Open platform console" })).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Home menus" })).not.toBeInTheDocument();
    expect(api.fetchWorkspaceDashboard).not.toHaveBeenCalled();
  });
});
