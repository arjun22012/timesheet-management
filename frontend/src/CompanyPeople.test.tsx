import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import { AuthProvider } from "./auth";
import {
  clearAuthSession,
  navItemsForSession,
  setAuthSession,
  type AuthSession,
} from "./authSession";
import { personType } from "./platformData";

const api = vi.hoisted(() => {
  const lists = [
    "listCompanyInhouseStudents",
    "listPlatformInhouseStudents",
    "listPlatformCredentials",
    "listPlatformTenants",
    "listTenantRoles",
    "listStaff",
    "listWorkers",
    "listProjects",
    "listVaultDocuments",
    "listMemberships",
    "listTimesheets",
    "listTimesheetAssignments",
    "listWorkerAssignments",
    "listNotSetUp",
  ];
  const others = [
    "getCompanyInhouseStudent",
    "getExcelTimesheetContext",
    "getPlatformExcelTemplate",
    "getStaffUserProfile",
    "updateStaffUserProfile",
    "getPlatformPersonProfile",
    "downloadCompanyExcelTimesheet",
    "downloadPlatformExcelTimesheet",
    "inviteStaff",
    "invitePlatformUser",
  ];
  return Object.fromEntries([...lists, ...others].map((name) => [name, vi.fn()])) as Record<
    string,
    ReturnType<typeof vi.fn>
  >;
});

vi.mock("./api", async () => ({
  ...(await vi.importActual<typeof import("./api")>("./api")),
  ...api,
}));

function sessionFor(overrides: Partial<AuthSession> = {}): AuthSession {
  const payload = btoa(
    JSON.stringify({ email: "boss@one.example", exp: Math.floor(Date.now() / 1000) + 3600 }),
  );
  return {
    email: "boss@one.example",
    displayName: "Signed In",
    persona: "company_admin",
    tenantSlug: "one",
    membershipRole: "COMPANY_ADMIN",
    permissions: ["users.manage", "timesheets.manage", "workforce.read", "workforce.manage"],
    isPlatformAdmin: false,
    accessToken: `${payload}.testdsig`,
    ...overrides,
  };
}

const newClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

function open(path: string, client = newClient()) {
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

const sheet = (id: string, start: string, end: string, notes: string) => ({
  id,
  period_start: start,
  period_end: end,
  original_filename: `${id}.xlsx`,
  scanned_rows: [{ date: start, hours: "8", notes }],
  created_at: "2026-12-21T15:00:00Z",
});

const person = (id: string, name: string, type: string, timesheets: unknown[] = []) => ({
  membership_id: id,
  tenant_slug: "one",
  tenant_name: "One Ltd",
  display_name: name,
  email: `${id}@one.example`,
  status: "ACTIVE",
  workforce_type: type,
  timesheets,
});

const ina = person("ina", "Ina House", "INHOUSE", [
  sheet("ina-late", "12/14/2026", "12/20/2026", "Payroll"),
  sheet("ina-early", "12/07/2026", "12/13/2026", "Hiring"),
]);
const stu = person("stu", "Stu Dent", "STUDENT", [
  sheet("stu-late", "12/14/2026", "12/20/2026", "Lab"),
]);

const role = (code: string, display_name: string, permissions: string[], extra = {}) => ({
  id: code,
  code,
  display_name,
  description: null,
  permissions,
  is_system: false,
  is_elevated: false,
  is_active: true,
  ...extra,
});

const signIn = (id: string, name: string, code: string, type: string, permissions: string[]) => ({
  membership_id: id,
  user_id: `user-${id}`,
  tenant_slug: "one",
  tenant_name: "One Ltd",
  tenant_status: "ACTIVE",
  display_name: name,
  email: `${id}@one.example`,
  role: code,
  role_code: code,
  role_label: code === "CON" ? "Consultant" : code,
  permissions,
  status: "ACTIVE",
  workforce_type: type,
});

const signIns = [
  signIn("boss", "Company Boss", "COMPANY_ADMIN", "CLIENT", ["users.manage"]),
  signIn("ops", "Olive Operations", "OPERATIONS_MANAGER", "CLIENT", []),
  signIn("money", "Molly Money", "ACCOUNTANT", "CLIENT", ["accounts.read"]),
  signIn("ina", "Ina House", "CON", "INHOUSE", ["timesheets.fill"]),
  signIn("stu", "Stu Dent", "CON", "STUDENT", ["timesheets.fill"]),
  signIn("cli", "Cli Ent", "CON", "CLIENT", ["timesheets.fill"]),
];

const worker = (id: string, first: string, last: string, email: string) => ({
  id,
  employee_number: id.toUpperCase(),
  legal_first_name: first,
  legal_last_name: last,
  preferred_name: first,
  work_email: email,
  technology_skills: [],
  status: "ACTIVE",
});

const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  for (const [name, mock] of Object.entries(api)) {
    mock.mockReset();
    mock.mockResolvedValue(name.startsWith("list") ? [] : {});
  }
  clearAuthSession();
  setAuthSession(sessionFor());
  api.listCompanyInhouseStudents.mockResolvedValue([ina, stu]);
  api.getCompanyInhouseStudent.mockResolvedValue(ina);
  api.getExcelTimesheetContext.mockResolvedValue({ template_ready: true });
  api.getPlatformExcelTemplate.mockResolvedValue(null);
  api.listStaff.mockResolvedValue(signIns);
  api.listPlatformCredentials.mockResolvedValue(signIns);
  api.listTenantRoles.mockResolvedValue([
    role("COMPANY_ADMIN", "Company admin", [], { is_elevated: true }),
    role("ACCOUNTANT", "Accountant", ["accounts.read"]),
    role("CON", "Consultant", ["timesheets.fill"]),
  ]);
  api.getStaffUserProfile.mockResolvedValue({
    linked: false,
    user_id: "user-ina",
    preferred_name: "Ina",
    legal_first_name: "Ina",
    legal_last_name: "House",
    status: "ACTIVE",
    work_email: "ina@one.example",
    can_edit: true,
  });
});

describe("company Inhouse and students", () => {
  it.each(["/inhouse-students", "/inhouse-students/ina", "/inhouse-students/invite"])(
    "sends the old company address %s to Users",
    async (path) => {
      open(path);
      expect(await screen.findByRole("heading", { name: "User management" })).toBeVisible();
      expect(screen.queryByRole("heading", { name: "Inhouse and students" })).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Inhouse and students" })).not.toBeInTheDocument();
    },
  );
});

describe("company Excel timesheets", () => {
  it("filters by person and period, and only reports the template", async () => {
    open("/timesheets/inhouse-students");
    expect(await screen.findByText(/Excel template is ready/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /template/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Company")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Type")).not.toBeInTheDocument();
    expect(screen.queryByText("Stu Dent")).not.toBeInTheDocument();
    const downloads = () => screen.getAllByRole("button", { name: /Download/ });
    await waitFor(() => expect(downloads()).toHaveLength(2));
    const period = within(screen.getByLabelText("Period")).getByRole("option", {
      name: /12\/07\/2026/,
    }) as HTMLOptionElement;
    choose("Period", period.value);
    expect(downloads()).toHaveLength(1);
    fireEvent.click(downloads()[0]);
    await waitFor(() =>
      expect(api.downloadCompanyExcelTimesheet).toHaveBeenCalledWith(
        "ina",
        "ina-early",
        "ina-early.xlsx",
      ),
    );
    expect(api.downloadPlatformExcelTimesheet).not.toHaveBeenCalled();
    expect(api.getPlatformExcelTemplate).not.toHaveBeenCalled();
  });

  it("shows one person's timesheets from the address", async () => {
    open("/timesheets/inhouse-students?person=ina");
    expect(await screen.findAllByRole("button", { name: /Download/ })).toHaveLength(2);
  });

  it("keeps Client timesheets separate and loads no Excel data there", async () => {
    open("/timesheets");
    const tabs = await screen.findByRole("navigation", { name: "Timesheet sections" });
    expect(within(tabs).getByRole("link", { name: "Client timesheets" })).toHaveClass("active");
    expect(within(tabs).getByRole("link", { name: "Inhouse employees" })).toHaveAttribute(
      "href",
      "/timesheets/inhouse-students",
    );
    expect(api.listCompanyInhouseStudents).not.toHaveBeenCalled();
    expect(api.getExcelTimesheetContext).not.toHaveBeenCalled();
  });
});

describe("who can open the section", () => {
  const paths = [
    "/inhouse-students",
    "/inhouse-students/ina",
    "/inhouse-students/invite",
    "/timesheets/inhouse-students",
  ];
  const menu = (session: AuthSession) => navItemsForSession(session).map((item) => item.to);

  const blocked: Array<[string, Partial<AuthSession>]> = [
    ["Operations", { membershipRole: "OPERATIONS_MANAGER", permissions: [] }],
    ["an employee", { persona: "employee", membershipRole: "CON", permissions: ["timesheets.fill"] }],
    ["a timesheet lead", { membershipRole: "LEAD", permissions: ["timesheets.manage"] }],
  ];

  it.each(blocked)("keeps %s out", async (_name, overrides) => {
    const session = sessionFor(overrides);
    setAuthSession(session);
    expect(menu(session)).not.toContain("/inhouse-students");
    for (const path of paths) {
      const view = open(path);
      await screen.findByRole("navigation", { name: "Primary navigation" });
      expect(screen.queryByRole("link", { name: "Ina House" })).not.toBeInTheDocument();
      view.unmount();
    }
    expect(api.listCompanyInhouseStudents).not.toHaveBeenCalled();
    expect(api.getCompanyInhouseStudent).not.toHaveBeenCalled();
    expect(api.inviteStaff).not.toHaveBeenCalled();
  });

  it("gives a user manager the people but not their timesheets", async () => {
    const session = sessionFor({ membershipRole: "PEOPLE_LEAD", permissions: ["users.manage"] });
    setAuthSession(session);
    expect(menu(session)).toContain("/staff");
    expect(menu(session)).not.toContain("/inhouse-students");
    const view = open("/inhouse-students/ina");
    expect(await screen.findByRole("heading", { name: "User management" })).toBeVisible();
    view.unmount();
    open("/timesheets/inhouse-students");
    await screen.findByRole("navigation", { name: "Primary navigation" });
    expect(screen.queryByRole("heading", { name: "Inhouse employee timesheets" })).toBeNull();
  });
});

describe("Type on every list of sign-ins", () => {
  it("counts Client only for employee roles", () => {
    expect(signIns.map(personType)).toEqual([null, null, null, "INHOUSE", "STUDENT", "CLIENT"]);
    expect(personType(undefined)).toBeNull();
    expect(personType({ role: "CON", workforce_type: "CLIENT" })).toBe("CLIENT");
  });

  const names = () =>
    signIns.map((row) => row.display_name).filter((name) => screen.queryAllByText(name).length > 0);

  it("filters the superadmin Credentials with the other filters and clears", async () => {
    setAuthSession(
      sessionFor({
        email: "root@gft.example",
        displayName: "Root",
        persona: "platform_admin",
        tenantSlug: null,
        membershipRole: null,
        permissions: [],
        isPlatformAdmin: true,
      }),
    );
    open("/platform/credentials?type=CLIENT");
    await screen.findByText("Cli Ent");
    expect(names()).toEqual(["Cli Ent"]);
    expect(screen.getByText("Type: Client")).toBeVisible();
    choose("Type", "INHOUSE");
    expect(names()).toEqual(["Ina House"]);
    choose("Role", "COMPANY_ADMIN");
    expect(names()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(names()).toHaveLength(6);
    expect(screen.getAllByText(/^Type: /)).toHaveLength(3);
  });

  it("filters the Users tables separately and hides students", async () => {
    open("/staff");
    const hr = await screen.findByRole("region", { name: "HR" });
    const shared = screen.getByRole("region", {
      name: "Employees, consultants and inhouse employees",
    });
    await within(hr).findByText("Company Boss");
    expect(within(hr).getByText("Olive Operations")).toBeVisible();
    expect(within(hr).getByText("Molly Money")).toBeVisible();
    expect(within(hr).getByText("Company Boss").closest("tr")).toHaveTextContent("COMPANY_ADMIN");
    expect(within(hr).getByText("Company Boss").closest("tr")).toHaveTextContent("Active");
    expect(within(hr).queryByLabelText("HR status")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("User role")).not.toBeInTheDocument();
    expect(within(hr).queryByLabelText("People")).not.toBeInTheDocument();
    expect(within(shared).getByText("Ina House")).toBeVisible();
    expect(within(shared).queryByText("Olive Operations")).not.toBeInTheDocument();
    expect(within(shared).getByText("Cli Ent")).toBeVisible();
    expect(screen.queryByText("Stu Dent")).not.toBeInTheDocument();
    fireEvent.change(within(shared).getByLabelText("People"), { target: { value: "INHOUSE" } });
    expect(within(shared).getByText("Ina House")).toBeVisible();
    expect(within(shared).queryByText("Cli Ent")).not.toBeInTheDocument();
    expect(within(hr).getByText("Company Boss")).toBeVisible();
    expect(within(hr).getByText("Olive Operations")).toBeVisible();
    expect(within(hr).getByText("Molly Money")).toBeVisible();
    fireEvent.change(within(shared).getByLabelText("People"), { target: { value: "CONSULTANT" } });
    expect(within(shared).getByText("Cli Ent")).toBeVisible();
    expect(within(shared).queryByText("Ina House")).not.toBeInTheDocument();
    expect(within(hr).getByText("Company Boss")).toBeVisible();
    expect(within(hr).getByText("Molly Money")).toBeVisible();
    fireEvent.change(within(shared).getByLabelText("People"), { target: { value: "" } });
    expect(within(shared).getByText("Ina House")).toBeVisible();
    expect(within(shared).getByText("Cli Ent")).toBeVisible();
  });

  it("opens Employee details from Users and keeps the employee replica", async () => {
    api.listWorkers.mockResolvedValue([
      worker("w1", "Cli", "Ent", "cli@one.example"),
      worker("w2", "Rec", "Ordonly", "record@one.example"),
    ]);
    open("/staff");
    fireEvent.click(await screen.findByRole("listitem", { name: "Employee details" }));
    expect(await screen.findByRole("heading", { name: "Employee 360" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to Users" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Employees" })).not.toBeInTheDocument();
    await screen.findByText("Ina House");
    expect(screen.getByRole("button", { name: "Add employee" })).toBeVisible();
  });

  it("sends the old Employees address to the Users employee page", async () => {
    api.listWorkers.mockResolvedValue([
      worker("w1", "Cli", "Ent", "cli@one.example"),
      worker("w2", "Rec", "Ordonly", "record@one.example"),
    ]);
    open("/employees");
    expect(await screen.findByRole("heading", { name: "Employee 360" })).toBeVisible();
    await screen.findByText("Ina House");
    expect(screen.getByRole("status")).toHaveTextContent("7 people");
    choose("Type", "CLIENT");
    expect(names()).toEqual(["Cli Ent"]);
    expect(screen.getByText("1 person")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Search employees"), { target: { value: "ina" } });
    expect(screen.getByText("No person matches these filters.")).toBeVisible();
    choose("Type", "INHOUSE");
    expect(names()).toEqual(["Ina House"]);
  });

  it("filters Workforce employee records by the matching sign-in", async () => {
    api.listWorkers.mockResolvedValue([
      worker("w1", "Cli", "Ent", "CLI@one.example"),
      worker("w2", "Rec", "Ordonly", "record@one.example"),
    ]);
    open("/workforce/employees");
    await screen.findByText("Rec Ordonly");
    fireEvent.change(await screen.findByLabelText("Type"), { target: { value: "CLIENT" } });
    expect(screen.getByText("Cli Ent")).toBeVisible();
    expect(screen.queryByText("Rec Ordonly")).not.toBeInTheDocument();
    expect(within(screen.getByLabelText("Type")).queryByRole("option", { name: "Student" })).not.toBeInTheDocument();
    choose("Type", "INHOUSE");
    expect(screen.getByText("No employee has this type.")).toBeVisible();
  });

  it("lists every employee until a project is selected", async () => {
    api.listWorkers.mockResolvedValue([
      worker("w1", "Cli", "Ent", "cli@one.example"),
      worker("w2", "Ina", "House", "ina@one.example"),
    ]);
    api.listProjects.mockResolvedValue([
      { id: "p1", name: "Harbor", code: "HAR" },
    ]);
    api.listWorkerAssignments.mockResolvedValue([
      { id: "a1", worker_id: "w2", project_id: "p1" },
    ]);
    open("/workforce/employees");
    await screen.findByText("Cli Ent");
    expect(screen.getByText("Ina House")).toBeVisible();
    fireEvent.change(await screen.findByLabelText("Project"), { target: { value: "p1" } });
    expect(screen.getByText("Ina House")).toBeVisible();
    expect(screen.queryByText("Cli Ent")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add employee to this project" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Identity document upload" })).not.toBeInTheDocument();
  });
});
