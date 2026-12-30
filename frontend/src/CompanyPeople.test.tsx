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
  it("lists the company's people without a company column or filter", async () => {
    open("/inhouse-students");
    expect(await screen.findByRole("link", { name: "Ina House" })).toHaveAttribute(
      "href",
      "/inhouse-students/ina",
    );
    expect(screen.getByRole("link", { name: "Invite user" })).toHaveAttribute(
      "href",
      "/inhouse-students/invite",
    );
    expect(screen.queryByLabelText("Company")).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Company" })).not.toBeInTheDocument();
    expect(screen.queryByText("Payroll")).not.toBeInTheDocument();
    choose("Type", "STUDENT");
    expect(screen.queryByRole("link", { name: "Ina House" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Stu Dent" })).toBeVisible();
    expect(screen.getByText("1 person")).toBeVisible();
    expect(api.listPlatformInhouseStudents).not.toHaveBeenCalled();
  });

  it("opens a person through the company's own profile and document routes", async () => {
    open("/inhouse-students/ina");
    expect(await screen.findByRole("heading", { name: "Personal" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Edit" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Add document" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Document vault" })).toBeVisible();
    expect(screen.getByRole("link", { name: "View timesheets" })).toHaveAttribute(
      "href",
      "/timesheets/inhouse-students?person=ina",
    );
    expect(screen.queryByText("Payroll")).not.toBeInTheDocument();
    expect(api.getStaffUserProfile.mock.calls[0]).toContain("ina");
    expect(api.listVaultDocuments.mock.calls[0][0]).toBe("ina");
    expect(api.listVaultDocuments.mock.calls[0][1]).not.toBe(true);
    expect(api.getPlatformPersonProfile).not.toHaveBeenCalled();
  });

  it("invites an Inhouse employee or student with an employee role only", async () => {
    api.inviteStaff.mockResolvedValue({
      membership_id: "new",
      email: "new@one.example",
      role_code: "CON",
      status: "ACTIVE",
      workforce_type: "STUDENT",
    });
    open("/inhouse-students/invite");
    await waitFor(() => expect(screen.getByLabelText("Role")).toHaveValue("CON"));
    const labels = (name: string) =>
      within(screen.getByLabelText(name))
        .getAllByRole("option")
        .map((option) => option.textContent);
    expect(labels("Role")).toEqual(["Consultant"]);
    expect(labels("Type")).toEqual(["Inhouse", "Student"]);
    expect(screen.getByLabelText("Type")).toHaveValue("INHOUSE");
    expect(screen.queryByLabelText("Company")).not.toBeInTheDocument();
    choose("Type", "STUDENT");
    choose("Full name", "New Person");
    choose("Corporate email", "new@one.example");
    fireEvent.click(screen.getByLabelText("Set a password"));
    choose("Password", "ValidPass-123!");
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("link", { name: "Open details" })).toHaveAttribute(
      "href",
      "/inhouse-students/new",
    );
    expect(api.inviteStaff).toHaveBeenCalledWith("boss@one.example", {
      email: "new@one.example",
      display_name: "New Person",
      role: "CON",
      password: "ValidPass-123!",
      workforce_type: "STUDENT",
    });
    expect(api.invitePlatformUser).not.toHaveBeenCalled();
    expect(api.listPlatformTenants).not.toHaveBeenCalled();
  });

  it("points to role permissions when the company has no employee role", async () => {
    api.listTenantRoles.mockResolvedValue([role("ACCOUNTANT", "Accountant", ["accounts.read"])]);
    open("/inhouse-students/invite");
    expect(await screen.findByText(/no employee role yet/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Send invitation" })).toBeDisabled();
  });

  it("does not show one company's people after switching to another", async () => {
    const client = newClient();
    const first = open("/inhouse-students", client);
    await screen.findByRole("link", { name: "Ina House" });
    first.unmount();
    setAuthSession(sessionFor({ tenantSlug: "two" }));
    api.listCompanyInhouseStudents.mockReturnValue(new Promise(() => {}));
    open("/inhouse-students", client);
    await screen.findByRole("heading", { name: "Inhouse and students" });
    expect(screen.queryByRole("link", { name: "Ina House" })).not.toBeInTheDocument();
  });
});

describe("company Excel timesheets", () => {
  it("filters by person, type and period, and only reports the template", async () => {
    open("/timesheets/inhouse-students");
    expect(await screen.findByText(/Excel template is ready/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /template/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Company")).not.toBeInTheDocument();
    const downloads = () => screen.getAllByRole("button", { name: /Download/ });
    await waitFor(() => expect(downloads()).toHaveLength(3));
    choose("Type", "INHOUSE");
    expect(downloads()).toHaveLength(2);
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
    open("/timesheets/inhouse-students?person=stu");
    expect(await screen.findAllByRole("button", { name: /Download/ })).toHaveLength(1);
  });

  it("keeps Client timesheets separate and loads no Excel data there", async () => {
    open("/timesheets");
    const tabs = await screen.findByRole("navigation", { name: "Timesheet sections" });
    expect(within(tabs).getByRole("link", { name: "Client timesheets" })).toHaveClass("active");
    expect(within(tabs).getByRole("link", { name: "Inhouse and students" })).toHaveAttribute(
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
    expect(menu(session)).toContain("/inhouse-students");
    const view = open("/inhouse-students/ina");
    expect(await screen.findByRole("heading", { name: "Personal" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "View timesheets" })).not.toBeInTheDocument();
    view.unmount();
    open("/timesheets/inhouse-students");
    await screen.findByRole("navigation", { name: "Primary navigation" });
    expect(screen.queryByRole("heading", { name: "Inhouse and student timesheets" })).toBeNull();
  });
});

describe("Type on every list of sign-ins", () => {
  it("counts Client only for employee roles", () => {
    expect(signIns.map(personType)).toEqual([null, null, "INHOUSE", "STUDENT", "CLIENT"]);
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
    expect(names()).toHaveLength(5);
    expect(screen.getAllByText(/^Type: /)).toHaveLength(3);
  });

  it("filters the Users directory and shows the matching count", async () => {
    open("/staff");
    const tile = await screen.findAllByLabelText("Company directory");
    fireEvent.click(tile[0]);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Ina House");
    expect(within(dialog).getByText("5 users")).toBeVisible();
    fireEvent.change(within(dialog).getByLabelText("Type"), { target: { value: "STUDENT" } });
    expect(within(dialog).getByText("1 user")).toBeVisible();
    expect(within(dialog).getByText("Stu Dent")).toBeVisible();
    expect(within(dialog).queryByText("Company Boss")).not.toBeInTheDocument();
  });

  it("filters Employees together with search and shows each person once", async () => {
    api.listWorkers.mockResolvedValue([
      worker("w1", "Cli", "Ent", "cli@one.example"),
      worker("w2", "Rec", "Ordonly", "record@one.example"),
    ]);
    open("/employees");
    await screen.findByText("Ina House");
    expect(screen.getByRole("status")).toHaveTextContent("6 people");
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
    choose("Type", "STUDENT");
    expect(screen.getByText("No employee has this type.")).toBeVisible();
  });
});
