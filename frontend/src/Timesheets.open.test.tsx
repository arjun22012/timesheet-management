import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Timesheets } from "./Timesheets";

const authState = vi.hoisted(() => ({
  session: {
    email: "padma@example.com",
    displayName: "Padma",
    persona: "employee" as const,
    tenantSlug: "gft",
    membershipRole: "WORKER",
    permissions: ["timesheets.read"],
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
  getTimesheetDashboard: vi.fn(),
  listTimesheetSetups: vi.fn(),
  listTimesheetPolicies: vi.fn(),
  listTimesheetVersions: vi.fn(),
  listTimesheetReviews: vi.fn(),
  listTimesheetNotifications: vi.fn(),
  listTimesheetAssignments: vi.fn(),
  listTimesheetDocuments: vi.fn(),
  replaceTimesheetDocument: vi.fn(),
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

describe("Timesheets worker open path (BUG-OPEN-TS)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listTimesheets.mockResolvedValue([
      {
        id: "sheet-1",
        setup_id: "setup-1",
        worker_id: "worker-1",
        period_start: "2026-12-01",
        period_end: "2026-12-07",
        status: "PENDING_SUBMISSION",
        current_version_id: "ver-1",
        etag: 1,
        updated_at: "2026-12-01T00:00:00Z",
        employee_name: "Padmavathi Kurri",
        employee_number: "11233",
        department: "Yashwanth Reddy",
        total_minutes: 0,
        client_name: "SAI",
        project_name: "Yashwanth Reddy",
      },
    ]);
    api.getTimesheet.mockResolvedValue({
      id: "sheet-1",
      setup_id: "setup-1",
      worker_id: "worker-1",
      period_start: "2026-12-01",
      period_end: "2026-12-07",
      status: "PENDING_SUBMISSION",
      current_version_id: "ver-1",
      etag: 1,
      updated_at: "2026-12-01T00:00:00Z",
      employee_name: "Padmavathi Kurri",
      employee_number: "11233",
      department: "Yashwanth Reddy",
      total_minutes: 0,
      client_name: "SAI",
      project_name: "Yashwanth Reddy",
      version: {
        id: "ver-1",
        version_number: 1,
        state: "DRAFT",
        regular_minutes: 0,
        overtime_minutes: 0,
        other_minutes: 0,
        total_minutes: 0,
      },
      entries: [],
      fill_projects: [{ id: "p1", code: "DEMO", name: "Yashwanth Reddy", status: "ACTIVE" }],
      default_project_code: "DEMO",
    });
    api.getTimesheetDashboard.mockResolvedValue({
      active_setups: [],
      pending_timesheets: [],
      review_queue: [],
    });
    api.listTimesheetSetups.mockResolvedValue([]);
    api.listTimesheetPolicies.mockResolvedValue([]);
    api.listTimesheetVersions.mockResolvedValue([]);
    api.listTimesheetReviews.mockResolvedValue([]);
    api.listTimesheetNotifications.mockResolvedValue([]);
    api.listTimesheetAssignments.mockResolvedValue([]);
    api.listTimesheetDocuments.mockResolvedValue([]);
    api.listWorkers.mockResolvedValue([]);
    api.listStaff.mockResolvedValue([]);
  });

  it("opens My timesheets for workers on /timesheets", async () => {
    renderAt("/timesheets");
    expect((await screen.findAllByRole("heading", { name: "My timesheets" })).length).toBeGreaterThan(0);
    await waitFor(() => expect(api.listTimesheets).toHaveBeenCalled());
    expect(await screen.findByText("12/01/2026 – 12/07/2026")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open" })).toBeInTheDocument();
  });

  it("opens sheet dialog from ?sheet= with loading then editor grid", async () => {
    let resolveSheet: (value: unknown) => void = () => undefined;
    api.getTimesheet.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSheet = resolve;
        }),
    );
    renderAt("/timesheets?sheet=sheet-1");
    expect((await screen.findAllByText("Loading timesheet…")).length).toBeGreaterThan(0);
    resolveSheet({
      id: "sheet-1",
      setup_id: "setup-1",
      worker_id: "worker-1",
      period_start: "2026-12-01",
      period_end: "2026-12-07",
      status: "PENDING_SUBMISSION",
      current_version_id: "ver-1",
      etag: 1,
      updated_at: "2026-12-01T00:00:00Z",
      employee_name: "Padmavathi Kurri",
      employee_number: "11233",
      department: "Yashwanth Reddy",
      total_minutes: 0,
      client_name: "SAI",
      project_name: "Yashwanth Reddy",
      version: {
        id: "ver-1",
        version_number: 1,
        state: "DRAFT",
        regular_minutes: 0,
        overtime_minutes: 0,
        other_minutes: 0,
        total_minutes: 0,
      },
      entries: [],
      fill_projects: [{ id: "p1", code: "DEMO", name: "Yashwanth Reddy", status: "ACTIVE" }],
      default_project_code: "DEMO",
    });
    await waitFor(() => expect(api.getTimesheet).toHaveBeenCalledWith("sheet-1", "padma@example.com"));
    expect(await screen.findByRole("heading", { name: "Daily hours" })).toBeInTheDocument();
    expect(screen.getByText(/Enter hours for each weekday/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save draft/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Submit$/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/Hours for 2026-12-01/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Check-in/i)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "PDF attachment" })).toBeInTheDocument();
    expect(screen.getByLabelText(/Attach PDF \(under 5 MB\)/i)).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Daily hours" }).className).toContain(
      "timesheet-hours-grid",
    );
  });

  it("surfaces an error when sheet open fails", async () => {
    api.getTimesheet.mockRejectedValue(new Error("Timesheet not found"));
    renderAt("/timesheets?sheet=missing");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Timesheet not found|could not be opened/i);
  });
});
