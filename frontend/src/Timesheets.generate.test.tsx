import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Timesheets } from "./Timesheets";

const authState = vi.hoisted(() => ({
  session: {
    email: "admin@example.com",
    displayName: "Admin",
    persona: "company_admin" as const,
    tenantSlug: "gft",
    membershipRole: "COMPANY_ADMIN",
    permissions: ["timesheets.manage", "timesheets.approve"],
    isPlatformAdmin: false,
    accessToken: "test.token",
  },
}));

vi.mock("./auth", () => ({
  useAuth: () => ({ session: authState.session, logout: vi.fn() }),
}));

const api = vi.hoisted(() => ({
  listTimesheets: vi.fn(),
  getTimesheet: vi.fn(),
  listTimesheetSetups: vi.fn(),
  listTimesheetPolicies: vi.fn(),
  listTimesheetAssignments: vi.fn(),
  listTimesheetDocuments: vi.fn(),
  listWorkers: vi.fn(),
  listStaff: vi.fn(),
}));

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    ...api,
  };
});

function renderAt(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/timesheets" element={<Timesheets />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Timesheets generate dialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listTimesheets.mockResolvedValue([]);
    api.listTimesheetSetups.mockResolvedValue([
      {
        id: "setup-1",
        worker_id: "worker-1",
        project_id: "project-1",
        active: true,
        effective_start: "2026-01-01",
        effective_end: null,
      },
    ]);
    api.listTimesheetPolicies.mockResolvedValue([{ id: "policy-1", week_start: 0, approval_route: "EMPLOYER_ONLY" }]);
    api.listTimesheetAssignments.mockResolvedValue([]);
    api.listTimesheetDocuments.mockResolvedValue([]);
    api.listWorkers.mockResolvedValue([
      {
        id: "worker-1",
        employee_number: "GWFF03",
        legal_first_name: "Grid",
        legal_last_name: "Worker",
      },
    ]);
    api.listStaff.mockResolvedValue([]);
  });

  it("keeps the core hub and hides unused timesheet panels", async () => {
    renderAt("/timesheets");
    expect(await screen.findByRole("heading", { name: "Timesheet workspace" })).toBeInTheDocument();
    expect(screen.queryByText(/Signed in as/i)).not.toBeInTheDocument();
    expect(screen.getByRole("listitem", { name: "Generate timesheets" })).toBeInTheDocument();
    expect(screen.getByRole("listitem", { name: "Manage timesheets" })).toBeInTheDocument();
    expect(screen.getByRole("listitem", { name: "Create policy" })).toBeInTheDocument();
    expect(screen.getByRole("listitem", { name: "Existing policies" })).toBeInTheDocument();
    expect(screen.getByRole("listitem", { name: "Connect assignment" })).toBeInTheDocument();
    expect(screen.queryByRole("listitem", { name: "Overview" })).not.toBeInTheDocument();
    expect(screen.queryByRole("listitem", { name: "Project setups" })).not.toBeInTheDocument();
    expect(screen.queryByRole("listitem", { name: "Invitations & reminders" })).not.toBeInTheDocument();
  });

  it("opens an organised generate dialog with one primary action", async () => {
    renderAt("/timesheets");
    fireEvent.click(await screen.findByRole("listitem", { name: "Generate timesheets" }));
    expect(await screen.findByRole("heading", { name: "Generate timesheets" })).toBeInTheDocument();
    expect(
      screen.getByText("Create weekly or monthly timesheets for employees with an active setup."),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Period" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Employees" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Summary" })).toBeInTheDocument();
    expect(screen.getByLabelText("Period type")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Weekly" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Monthly (4 weeks from start)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate timesheets" })).toBeInTheDocument();
    expect(screen.queryByText(/week_start/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Covers through")).not.toBeInTheDocument();
  });
});
