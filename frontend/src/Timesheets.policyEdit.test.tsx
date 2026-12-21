import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  createTimesheetPolicy: vi.fn(),
  updateTimesheetPolicy: vi.fn(),
  deleteTimesheetPolicy: vi.fn(),
}));

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    ...api,
  };
});

const existingPolicy = {
  id: "policy-1",
  name: "Hover rows employer policy",
  cadence: "WEEKLY" as const,
  timezone: "America/New_York",
  week_start: 0,
  increment_minutes: 15,
  standard_weekly_minutes: 2400,
  standard_work_days: 5,
  standard_daily_minutes: 480,
  maximum_daily_minutes: 960,
  maximum_weekly_minutes: 4800,
  notes_required: false,
  project_code_required: false,
  submission_deadline_days: 2,
  grace_period_days: 1,
  reminder_days: [2, 1, 0],
  late_behavior: "ALLOW_WITH_WARNING",
  approval_route: "EMPLOYER_ONLY",
  allow_withdrawal: true,
  active: true,
};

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

describe("Timesheets timing policy split pop-outs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listTimesheets.mockResolvedValue([]);
    api.listTimesheetSetups.mockResolvedValue([]);
    api.listTimesheetPolicies.mockResolvedValue([existingPolicy]);
    api.listTimesheetAssignments.mockResolvedValue([]);
    api.listTimesheetDocuments.mockResolvedValue([]);
    api.listWorkers.mockResolvedValue([]);
    api.listStaff.mockResolvedValue([]);
    api.createTimesheetPolicy.mockResolvedValue({ ...existingPolicy, id: "policy-2", name: "New" });
    api.updateTimesheetPolicy.mockResolvedValue({
      ...existingPolicy,
      name: "Updated policy",
      cadence: "MONTHLY",
    });
    api.deleteTimesheetPolicy.mockResolvedValue(undefined);
  });

  it("keeps create and existing policies in separate hub actions", async () => {
    renderAt("/timesheets");
    expect(await screen.findByRole("listitem", { name: "Create policy" })).toBeInTheDocument();
    expect(screen.getByRole("listitem", { name: "Existing policies" })).toBeInTheDocument();
    expect(screen.queryByRole("listitem", { name: "Timing policy" })).not.toBeInTheDocument();
  });

  it("opens Create policy with only the create form", async () => {
    renderAt("/timesheets");
    fireEvent.click(await screen.findByRole("listitem", { name: "Create policy" }));
    expect(await screen.findByRole("heading", { name: "Create policy" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Identity" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Schedule" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Approval" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Defaults applied" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add policy" })).toBeInTheDocument();
    expect(screen.queryByText("Hover rows employer policy")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("edits an existing policy inside Existing policies", async () => {
    renderAt("/timesheets");
    fireEvent.click(await screen.findByRole("listitem", { name: "Existing policies" }));
    expect(await screen.findByText("Hover rows employer policy")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Name" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Cadence" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Approval" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Edit" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Delete" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add policy/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(await screen.findByRole("button", { name: "Save changes" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Updated policy" } });
    fireEvent.change(screen.getByLabelText("Cadence"), { target: { value: "MONTHLY" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api.updateTimesheetPolicy).toHaveBeenCalledWith(
        "policy-1",
        expect.objectContaining({
          name: "Updated policy",
          cadence: "MONTHLY",
          approval_route: "EMPLOYER_ONLY",
        }),
        "admin@example.com",
      ),
    );
  });

  it("confirms delete from Existing policies", async () => {
    renderAt("/timesheets");
    fireEvent.click(await screen.findByRole("listitem", { name: "Existing policies" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("heading", { name: "Delete timing policy" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete policy" }));
    await waitFor(() =>
      expect(api.deleteTimesheetPolicy).toHaveBeenCalledWith("policy-1", "admin@example.com"),
    );
  });
});
