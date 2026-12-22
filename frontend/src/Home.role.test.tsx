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

function cardLabels() {
  return [...screen.getByRole("navigation", { name: "Home menus" }).querySelectorAll("a")].map(
    (node) => node.textContent ?? "",
  );
}

describe("role-based Home menus", () => {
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
      active_setups: [],
      pending_timesheets: [],
      review_queue: [],
    });
    api.listTimesheetSetups.mockResolvedValue([]);
    api.listTimesheetPolicies.mockResolvedValue([]);
    api.listInboxNotifications.mockResolvedValue([]);
  });

  it("shows consultant only Timesheets and Alerts", async () => {
    authState.session = session("CON", "employee", CON_PERMISSIONS);
    renderHome();

    await waitFor(() => {
      expect(screen.getByRole("navigation", { name: "Home menus" })).toBeVisible();
    });
    const labels = cardLabels();
    expect(labels.some((text) => text.startsWith("Timesheets"))).toBe(true);
    expect(labels.some((text) => text.startsWith("Alerts"))).toBe(true);
    expect(labels).toHaveLength(2);
    expect(screen.queryByRole("link", { name: /Users/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Employees/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Accounts/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Audit/i })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Timesheet" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Announcements" })).toBeVisible();
  });

  it("shows company admin every company menu", async () => {
    authState.session = session("COMPANY_ADMIN", "company_admin");
    renderHome();

    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Users/ })).toBeVisible();
    });
    for (const label of [
      "Users",
      "Employees",
      "Customer: Client",
      "Customer: Vendor",
      "Customer: Implementation",
      "Customer: Mapping",
      "Workforce",
      "Upload docs",
      "Repository",
      "Doc settings",
      "Timesheets",
      "Accounts",
      "Alerts",
      "Audit",
    ]) {
      expect(screen.getByRole("link", { name: new RegExp(label) })).toBeVisible();
    }
    await waitFor(() => {
      expect(screen.getByText("1 open timesheet")).toBeVisible();
    });
    expect(screen.getByText("2 unread alerts")).toBeVisible();
  });

  it("shows operations manager the same company menus without Users", async () => {
    authState.session = session("OPERATIONS_MANAGER", "company_admin");
    renderHome();

    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Employees/ })).toBeVisible();
    });
    expect(screen.queryByRole("link", { name: /Users/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Employees/ })).toBeVisible();
    expect(screen.getByRole("link", { name: /Audit/ })).toBeVisible();
    expect(screen.getByRole("link", { name: /Accounts/ })).toBeVisible();
  });

  it("shows accountant the accountant menus without admin-only cards", async () => {
    authState.session = session("ACC", "company_admin", ACC_PERMISSIONS);
    renderHome();

    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Accounts/ })).toBeVisible();
    });
    expect(screen.getByRole("link", { name: /Employees/ })).toBeVisible();
    expect(screen.getByRole("link", { name: /Customer: Client/ })).toBeVisible();
    expect(screen.getByRole("link", { name: /Upload docs/ })).toBeVisible();
    expect(screen.getByRole("link", { name: /Timesheets/ })).toBeVisible();
    expect(screen.queryByRole("link", { name: /Users/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Repository/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Doc settings/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Audit/ })).not.toBeInTheDocument();
  });

  it("keeps super admin off tenant Home cards", () => {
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
