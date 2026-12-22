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
});
