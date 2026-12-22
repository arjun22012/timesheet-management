import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConsultantTimesheets } from "./ConsultantTimesheets";
import type { AuthSession } from "./authSession";

const authState = vi.hoisted(() => ({
  session: null as AuthSession | null,
}));

vi.mock("./auth", () => ({
  useAuth: () => ({ session: authState.session, logout: vi.fn() }),
}));

vi.mock("./Timesheets", () => ({
  TimesheetHoursEditor: () => <div>Hours editor</div>,
}));

const api = vi.hoisted(() => ({
  getTimesheetDashboard: vi.fn(),
  listTimesheetSetups: vi.fn(),
  listTimesheets: vi.fn(),
  getTimesheet: vi.fn(),
  ensureTimesheetPeriod: vi.fn(),
  withdrawTimesheet: vi.fn(),
  correctTimesheet: vi.fn(),
}));

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    ...api,
  };
});

function renderTimesheets() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/timesheets?tab=pending"]}>
        <ConsultantTimesheets />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ConsultantTimesheets", () => {
  beforeEach(() => {
    authState.session = {
      email: "consultant@example.com",
      displayName: "Consultant",
      persona: "employee",
      tenantSlug: "gft",
      membershipRole: "CON",
      permissions: ["timesheets.fill", "timesheets.read", "notifications.read"],
      isPlatformAdmin: false,
      accessToken: "test.token",
    };
    api.getTimesheetDashboard.mockResolvedValue({
      active_setups: [],
      pending_timesheets: [],
      review_queue: [],
    });
    api.listTimesheetSetups.mockResolvedValue([]);
    api.listTimesheets.mockResolvedValue([
      {
        id: "sheet-1",
        setup_id: "setup-1",
        worker_id: "worker-1",
        client_name: "Demo Client",
        project_name: "Demo Project",
        period_start: "2026-12-21",
        period_end: "2026-12-27",
        status: "PENDING_SUBMISSION",
        total_minutes: 0,
        current_version_id: "ver-1",
        etag: 1,
        updated_at: "2026-12-21T00:00:00Z",
      },
    ]);
    api.getTimesheet.mockResolvedValue({
      id: "sheet-1",
      setup_id: "setup-1",
      worker_id: "worker-1",
      client_name: "Demo Client",
      project_name: "Demo Project",
      period_start: "2026-12-21",
      period_end: "2026-12-27",
      status: "PENDING_SUBMISSION",
      total_minutes: 0,
      current_version_id: "ver-1",
      etag: 1,
      updated_at: "2026-12-21T00:00:00Z",
      employee_name: "Consultant",
      employee_number: "1001",
      department: "Demo Project",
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
    });
  });

  it("shows All, Pending, and Hours report tabs with status and date filters", async () => {
    renderTimesheets();

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /Pending/ })).toBeVisible();
    });
    expect(screen.getByRole("tab", { name: "All timesheets" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Hours report" })).toBeVisible();
    expect(screen.getByLabelText("Status")).toBeVisible();
    expect(screen.getByLabelText("From")).toBeVisible();
    expect(screen.getByLabelText("To")).toBeVisible();

    fireEvent.click(screen.getByRole("tab", { name: "Hours report" }));
    expect(screen.getByRole("heading", { name: "Hours report" })).toBeVisible();
    expect(screen.getByLabelText("Status")).toBeVisible();
    expect(screen.getByLabelText("From")).toBeVisible();
    expect(screen.getByLabelText("To")).toBeVisible();
    expect(screen.getByText(/Total hours/)).toBeVisible();
    expect(screen.queryByText(/Refer a Friend/i)).not.toBeInTheDocument();
  });

  it("opens hour entry in a centered dialog and returns to the list on close", async () => {
    renderTimesheets();

    const period = await screen.findByRole("button", { name: "12/21/2026 - 12/27/2026" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.querySelector(".consultant-detail")).toBeNull();

    fireEvent.click(period);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeVisible();
    expect(dialog.className).toContain("timesheet-entry-dialog");
    expect(await screen.findByRole("heading", { name: "Demo Client · Demo Project" })).toBeVisible();
    expect(screen.getByText(/12\/21\/2026 - 12\/27\/2026 · Not Submitted/)).toBeVisible();
    expect(screen.getByText("Hours editor")).toBeVisible();
    expect(document.querySelector(".consultant-split")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "12/21/2026 - 12/27/2026" })).toBeVisible();
    expect(screen.getByRole("tab", { name: /Pending/ })).toBeVisible();
  });
});
