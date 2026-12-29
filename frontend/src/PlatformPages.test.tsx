import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import type { CompanyApplication, InhouseStudent, PlatformCredential } from "./api";
import { AuthProvider } from "./auth";
import { clearAuthSession, setAuthSession, type AuthSession } from "./authSession";
import { formatTimestampDateUsa } from "./format";

const api = vi.hoisted(() => ({
  listPlatformTenants: vi.fn(),
  listPlatformCredentials: vi.fn(),
  listApplications: vi.fn(),
  listPlatformInhouseStudents: vi.fn(),
  listPlatformActivity: vi.fn(),
  getPlatformExcelTemplate: vi.fn(),
  createPlatformTenant: vi.fn(),
  updatePlatformTenant: vi.fn(),
  createPlatformCredential: vi.fn(),
  updatePlatformCredential: vi.fn(),
  deletePlatformCredential: vi.fn(),
  resendPlatformCredentialInvite: vi.fn(),
  forgotPassword: vi.fn(),
  decideApplication: vi.fn(),
  activateTenant: vi.fn(),
  clearApplication: vi.fn(),
  downloadPlatformExcelTimesheet: vi.fn(),
  listMemberships: vi.fn(),
}));

vi.mock("./api", async () => ({
  ...(await vi.importActual<typeof import("./api")>("./api")),
  ...api,
}));

function signIn(overrides: Partial<AuthSession> = {}) {
  const payload = btoa(
    JSON.stringify({ email: "admin@gftconnect.com", exp: Math.floor(Date.now() / 1000) + 3600 }),
  );
  setAuthSession({
    email: "admin@gftconnect.com",
    displayName: "GFT Connect Super Admin",
    persona: "platform_admin",
    tenantSlug: null,
    membershipRole: null,
    permissions: [],
    isPlatformAdmin: true,
    accessToken: `${payload}.testdsig`,
    ...overrides,
  });
}

function open(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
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

const DAY = 86_400_000;
const fromNow = (days: number) => new Date(Date.now() + days * DAY).toISOString();

const tenant = (slug: string, legal_name: string, display_name: string, ein: string | null) => ({
  id: `id-${slug}`,
  slug,
  legal_name,
  display_name,
  ein,
  status: "ACTIVE",
});

const signInRow = (
  id: string,
  display_name: string,
  overrides: Partial<PlatformCredential> = {},
): PlatformCredential => ({
  membership_id: id,
  tenant_id: "id-example",
  tenant_slug: "example",
  tenant_name: "Example",
  user_id: `user-${id}`,
  email: `${id}@example.com`,
  display_name,
  role: "COMPANY_ADMIN",
  status: "ACTIVE",
  has_password: true,
  invited_at: fromNow(-10),
  accepted_at: fromNow(-9),
  invitation_expires_at: null,
  ...overrides,
});

const application = (
  id: string,
  legal_name: string,
  overrides: Partial<CompanyApplication> = {},
): CompanyApplication => ({
  id,
  legal_name,
  trading_name: null,
  admin_name: "Pat Pending",
  admin_email: `${id}@pending.example`,
  jurisdiction: "US",
  status: "SUBMITTED",
  decision_reason: null,
  tenant_id: null,
  tenant_status: null,
  created_at: "2026-12-30T02:30:00Z",
  registration_number: "12-3456712",
  address_line1: "100 Example Avenue",
  city: "Albany",
  region: "NY",
  postal_code: "12207",
  country: "US",
  timezone: "America/New_York",
  currency: "USD",
  operating_countries: ["US", "CA"],
  terms_version: "2026-01",
  terms_accepted_at: "2026-12-30T02:30:00Z",
  reviewed_at: null,
  ...overrides,
});

const sheet = (id: string, period_start: string, period_end: string) => ({
  id,
  membership_id: "mem",
  period_start,
  period_end,
  original_filename: `${id}.xlsx`,
  uploaded_at: "2026-12-30T02:30:00Z",
  scanned_rows: [
    { date: period_start, hours: 7.5, notes: "Payroll" },
    { date: period_end, hours: null, notes: null },
  ],
});

const person = (id: string, display_name: string, overrides: Partial<InhouseStudent> = {}) =>
  ({
    membership_id: id,
    tenant_slug: "example",
    tenant_name: "Example",
    email: `${id}@example.com`,
    display_name,
    workforce_type: "INHOUSE",
    status: "ACTIVE",
    timesheets: [],
    ...overrides,
  }) as unknown as InhouseStudent;

const rowOf = (text: string) => within(screen.getByText(text).closest("tr")!);
const shownPeople = () =>
  within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[0].firstChild?.textContent);
const metric = (label: string) =>
  within(screen.getByRole("group", { name: "Key numbers" })).getByText(label).closest("a")!;

beforeEach(() => {
  vi.clearAllMocks();
  clearAuthSession();
  signIn();
  api.listMemberships.mockResolvedValue([]);
  api.listPlatformTenants.mockResolvedValue([
    tenant("example", "Example Ltd", "Example", "12-3456789"),
    tenant("gft", "GenFusion Technologies LLC", "GFT", "98-7654321"),
  ]);
  api.listPlatformCredentials.mockResolvedValue([
    signInRow("ada", "Ada Admin"),
    signInRow("wes", "Wes Worker", { role: "CONSULTANT", status: "DISABLED" }),
    signInRow("ivy", "Ivy Invited", {
      role: "CONSULTANT",
      status: "INVITED",
      has_password: false,
      invitation_expires_at: fromNow(3),
    }),
    signInRow("gia", "Gia Admin", {
      tenant_slug: "gft",
      tenant_name: "GFT",
      role: "OPERATIONS_MANAGER",
    }),
  ]);
  api.listApplications.mockResolvedValue([]);
  api.listPlatformInhouseStudents.mockResolvedValue([]);
  api.listPlatformActivity.mockResolvedValue([]);
  api.getPlatformExcelTemplate.mockResolvedValue({
    id: "template",
    original_filename: "template.xlsx",
    uploaded_at: "2026-12-30T02:30:00Z",
    byte_size: 1,
  });
});

describe("one page per superadmin address", () => {
  it.each([
    ["/platform", "Welcome GFT Connect Super Admin", "Home"],
    ["/platform/companies", "Companies", "Companies"],
    ["/platform/credentials", "Credentials", "Credentials"],
    ["/platform/applications", "Company applications", "Company applications"],
    ["/platform/inhouse-students", "Inhouse and students", "Inhouse and students"],
    ["/platform/timesheets", "Timesheets", "Timesheets"],
  ])("opens %s as its own page", async (path, title, menu) => {
    open(path);
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(title);
    const active = within(screen.getByRole("navigation", { name: "Primary navigation" }))
      .getAllByRole("link")
      .filter((link) => link.className.includes(" active"));
    expect(active.map((link) => link.textContent)).toEqual([menu]);
  });

  it("shows each kind of content on one page only", async () => {
    const parts: Array<[string, () => HTMLElement | null]> = [
      ["/platform", () => screen.queryByRole("group", { name: "Key numbers" })],
      ["/platform/companies", () => screen.queryByRole("button", { name: "Register company" })],
      ["/platform/credentials", () => screen.queryByRole("region", { name: "Sign-ins" })],
      [
        "/platform/applications",
        () => screen.queryByRole("navigation", { name: "Application status" }),
      ],
      ["/platform/inhouse-students", () => screen.queryByRole("region", { name: "People" })],
      ["/platform/timesheets", () => screen.queryByRole("region", { name: "Excel template" })],
    ];
    for (const [path] of parts) {
      const page = open(path);
      await screen.findByRole("heading", { level: 1 });
      expect(parts.filter(([, find]) => find()).map(([owner]) => owner)).toEqual([path]);
      page.unmount();
    }
  });

  it.each([
    "/platform",
    "/platform/companies",
    "/platform/credentials",
    "/platform/applications",
    "/platform/applications/app-1",
  ])("keeps a company admin out of %s", async (path) => {
    signIn({
      persona: "company_admin",
      tenantSlug: "example",
      membershipRole: "COMPANY_ADMIN",
      permissions: ["users.manage"],
      isPlatformAdmin: false,
    });
    open(path);
    await screen.findByRole("navigation", { name: "Primary navigation" });
    expect(api.listPlatformTenants).not.toHaveBeenCalled();
    expect(api.listPlatformCredentials).not.toHaveBeenCalled();
    expect(api.listApplications).not.toHaveBeenCalled();
    expect(api.listPlatformActivity).not.toHaveBeenCalled();
  });
});

describe("no Profile page for the superadmin", () => {
  it.each(["/profile", "/profile?membership=ada"])("sends %s to Home", async (path) => {
    open(path);
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Welcome");
    expect(screen.getByRole("group", { name: "Key numbers" })).toBeVisible();
  });

  it("shows the name at the top without a link", async () => {
    open("/platform/companies");
    const name = await screen.findByText("GFT Connect Super Admin");
    expect(name.closest("a")).toBeNull();
    expect(document.querySelector('a[href^="/profile"]')).toBeNull();
  });

  it("keeps Profile for a company admin", async () => {
    signIn({
      persona: "company_admin",
      tenantSlug: "example",
      membershipRole: "COMPANY_ADMIN",
      permissions: ["users.manage"],
      isPlatformAdmin: false,
    });
    open("/profile");
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("User profile");
    expect(screen.getByRole("link", { name: "User profile" })).toHaveAttribute("href", "/profile");
  });
});

describe("Home", () => {
  it("shows only real numbers and recent activity", async () => {
    const today = formatTimestampDateUsa(new Date());
    api.listPlatformTenants.mockResolvedValue([
      tenant("example", "Example Ltd", "Example", "12-3456789"),
      tenant("gft", "GenFusion Technologies LLC", "GFT", null),
    ]);
    api.listPlatformCredentials.mockResolvedValue([
      signInRow("ada", "Ada Admin", { user_id: "same" }),
      signInRow("ada-2", "Ada Admin", { user_id: "same" }),
      signInRow("old", "Old Invite", { status: "INVITED", invitation_expires_at: fromNow(-1) }),
      signInRow("new", "New Invite", { status: "INVITED", invitation_expires_at: fromNow(1) }),
    ]);
    api.listApplications.mockResolvedValue([
      application("a", "Waiting LLC"),
      application("b", "Approved LLC", { status: "APPROVED", tenant_status: "APPROVED" }),
      application("c", "Live LLC", { status: "APPROVED", tenant_status: "ACTIVE" }),
    ]);
    api.listPlatformInhouseStudents.mockResolvedValue([
      person("ina", "Ina House", {
        timesheets: [sheet("now", today, today), sheet("now-2", today, today)],
      }),
      person("stu", "Stu Dent", { timesheets: [sheet("old", "01/05/2026", "01/11/2026")] }),
    ]);
    api.listPlatformActivity.mockResolvedValue([
      {
        id: "1",
        action: "staff.invite",
        subject: "New Invite",
        company: "Example",
        actor: "Ada Admin",
        created_at: "2026-12-30T02:30:00Z",
      },
    ]);
    open("/platform");
    await screen.findByText("User invited");
    expect(screen.getByText("New Invite · Example")).toBeVisible();
    expect(screen.getByText("Ada Admin · 12/29/2026, 9:30 PM ET")).toBeVisible();
    await waitFor(() => expect(metric("Timesheets this period")).toHaveTextContent("1Of 2 people"));
    expect(metric("Companies")).toHaveTextContent("2");
    expect(metric("Active users")).toHaveTextContent("1");
    expect(metric("Applications waiting")).toHaveTextContent("1");
    expect(metric("Open invitations")).toHaveTextContent("21 need a new link");

    expect(screen.getAllByRole("region").map((part) => part.getAttribute("aria-label"))).toEqual([
      "Recent activity",
    ]);
    expect(within(screen.getByRole("group", { name: "Key numbers" })).getAllByRole("link")).toHaveLength(5);
    expect(api.getPlatformExcelTemplate).not.toHaveBeenCalled();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("says when there is no activity", async () => {
    open("/platform");
    expect(await screen.findByText("No activity recorded yet.")).toBeVisible();
  });

  it("keeps the other numbers when one request fails", async () => {
    api.listPlatformCredentials.mockRejectedValueOnce(new Error("Service is starting"));
    open("/platform");
    await waitFor(() => expect(metric("Active users")).toHaveTextContent("—Could not load"));
    await waitFor(() => expect(metric("Companies")).toHaveTextContent("22 active"));
  });

  it("does not call an invitation expired when an older server sends no date", async () => {
    api.listPlatformCredentials.mockResolvedValue([
      signInRow("ada", "Ada Admin"),
      signInRow("gia", "Gia Admin", { tenant_slug: "gft" }),
      signInRow("ivy", "Ivy", { status: "INVITED", invitation_expires_at: undefined }),
    ]);
    api.listPlatformActivity.mockRejectedValue(new Error("Not Found"));
    open("/platform");
    expect(await screen.findByRole("alert")).toHaveTextContent("Not Found");
    await waitFor(() =>
      expect(metric("Open invitations")).toHaveTextContent("1Not accepted yet"),
    );
  });
});

describe("actions Home used to link to", () => {
  it.each([
    ["/platform/companies", "Register company"],
    ["/platform/credentials", "Add user"],
  ])("opens the form from %s with %s", async (path, button) => {
    open(path);
    fireEvent.click(await screen.findByRole("button", { name: button }));
    expect(await screen.findByRole("dialog")).toBeVisible();
  });

  it("labels a company without an EIN on Companies", async () => {
    api.listPlatformTenants.mockResolvedValue([tenant("gft", "GFT LLC", "GFT", null)]);
    open("/platform/companies");
    expect(await screen.findByText(/EIN missing/)).toBeVisible();
  });
});

describe("Companies", () => {
  it("lists every company with counts and links to its people", async () => {
    open("/platform/companies");
    const card = within((await screen.findByRole("heading", { name: "Example Ltd" })).closest("li")!);
    await waitFor(() =>
      expect(card.getByRole("link", { name: "Sign-ins of Example Ltd" })).toHaveTextContent("(3)"),
    );
    expect(card.getByText(/Alias: Example · EIN 12-3456789/)).toBeVisible();
    expect(card.getByRole("link", { name: "Sign-ins of Example Ltd" })).toHaveAttribute(
      "href",
      "/platform/credentials?company=example",
    );
    expect(
      card.getByRole("link", { name: "Inhouse and students of Example Ltd" }),
    ).toHaveAttribute("href", "/platform/inhouse-students?company=example");
    fireEvent.change(screen.getByLabelText("Search companies"), { target: { value: "98-76" } });
    expect(screen.queryByRole("heading", { name: "Example Ltd" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "GenFusion Technologies LLC" })).toBeVisible();
  });

  it("keeps the register rules, and shows the enrollment link when email is not sent", async () => {
    api.createPlatformTenant.mockResolvedValue({
      tenant: tenant("acme", "Acme LLC", "Acme", "12-3456789"),
      credential: {
        membership_id: "m",
        email: "pat@acme.example",
        role: "COMPANY_ADMIN",
        status: "INVITED",
        invite_url: "https://site.example/invitations/token",
        email_sent: false,
      },
    });
    open("/platform/companies?new=1");
    const dialog = within(await screen.findByRole("dialog"));
    const type = (label: string, value: string) =>
      fireEvent.change(dialog.getByLabelText(label), { target: { value } });
    expect(dialog.queryByText(/slug/i)).not.toBeInTheDocument();
    type("Company name", "Acme LLC");
    type("EIN", "123456789");
    type("Password", "short");
    type("Confirm password", "other");
    fireEvent.click(dialog.getByRole("button", { name: "Register company" }));
    const errors = await dialog.findByRole("alert");
    for (const text of [
      "Enter the display name.",
      "Enter the admin name.",
      "Password must be at least 8 characters.",
      "Password and confirm password must match.",
    ]) {
      expect(errors).toHaveTextContent(text);
    }
    expect(api.createPlatformTenant).not.toHaveBeenCalled();

    type("Alias / display name", "Acme");
    type("Admin name", "Pat Admin");
    type("Email", "pat@acme.example");
    type("Password", "");
    type("Confirm password", "");
    fireEvent.click(dialog.getByRole("button", { name: "Register company" }));
    expect(await screen.findByLabelText("Enrollment link")).toHaveValue(
      "https://site.example/invitations/token",
    );
    expect(api.createPlatformTenant).toHaveBeenCalledWith({
      legal_name: "Acme LLC",
      display_name: "Acme",
      ein: "12-3456789",
      admin_email: "pat@acme.example",
      admin_display_name: "Pat Admin",
      admin_password: undefined,
      send_invite: true,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("edits a company", async () => {
    api.updatePlatformTenant.mockResolvedValue(tenant("gft", "GFT LLC", "GFT", "98-7654321"));
    open("/platform/companies");
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit company GenFusion Technologies LLC" }),
    );
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByLabelText("EIN")).toHaveValue("98-7654321");
    fireEvent.change(dialog.getByLabelText("Company name"), { target: { value: "GFT LLC" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save company" }));
    expect(await screen.findByText("Updated GFT.")).toBeVisible();
    expect(api.updatePlatformTenant).toHaveBeenCalledWith("id-gft", {
      legal_name: "GFT LLC",
      display_name: "GFT",
      ein: "98-7654321",
    });
  });
});

describe("Credentials", () => {
  it("filters by company, role, status and search", async () => {
    open("/platform/credentials?company=example");
    await screen.findByText("Ada Admin");
    await screen.findByRole("option", { name: "Example Ltd" });
    expect(shownPeople()).toEqual(["Ada Admin", "Wes Worker", "Ivy Invited"]);
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "EMPLOYEES" } });
    expect(shownPeople()).toEqual(["Wes Worker", "Ivy Invited"]);
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "DISABLED" } });
    expect(shownPeople()).toEqual(["Wes Worker"]);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(shownPeople()).toHaveLength(4);
    fireEvent.change(screen.getByLabelText("Search users"), { target: { value: "98-7654321" } });
    expect(shownPeople()).toEqual(["Gia Admin"]);
    fireEvent.change(screen.getByLabelText("Search users"), { target: { value: "nobody" } });
    expect(screen.getByText("No sign-in matches these filters.")).toBeVisible();
  });

  it("offers only the actions that fit each person", async () => {
    open("/platform/credentials");
    await screen.findByText("Ada Admin");
    const actions = (name: string) =>
      rowOf(name)
        .getAllByRole("button")
        .map((button) => button.textContent);
    expect(actions("Ada Admin")).toEqual(["Edit user", "Send reset link", "Block"]);
    expect(actions("Wes Worker")).toEqual(["Edit user", "Activate"]);
    expect(actions("Ivy Invited")).toEqual(["Edit user", "Resend invite"]);
    expect(rowOf("Ivy Invited").getByText(/^Link ends /)).toBeVisible();
    expect(rowOf("Wes Worker").getByText("Type: Client")).toBeVisible();
  });

  it("sends a reset link, blocks, activates and resends", async () => {
    api.forgotPassword.mockResolvedValue({ status: "ok", message: "" });
    api.updatePlatformCredential.mockImplementation((id: string) =>
      Promise.resolve({ membership_id: id, email: `${id}@example.com`, role: "", status: "" }),
    );
    api.resendPlatformCredentialInvite.mockResolvedValue({
      membership_id: "ivy",
      email: "ivy@example.com",
      role: "CONSULTANT",
      status: "INVITED",
      email_sent: false,
      email_error: "Mail server refused",
      invite_url: "https://site.example/invitations/new",
    });
    open("/platform/credentials");
    await screen.findByText("Ada Admin");
    fireEvent.click(rowOf("Ada Admin").getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByText("Password reset link sent to ada@example.com.")).toBeVisible();
    expect(api.forgotPassword).toHaveBeenCalledWith("ada@example.com");
    fireEvent.click(rowOf("Ada Admin").getByRole("button", { name: "Block" }));
    expect(await screen.findByText("Blocked ada@example.com.")).toBeVisible();
    expect(api.updatePlatformCredential).toHaveBeenLastCalledWith("ada", { status: "DISABLED" });
    fireEvent.click(rowOf("Wes Worker").getByRole("button", { name: "Activate" }));
    expect(await screen.findByText("Activated wes@example.com.")).toBeVisible();
    expect(api.updatePlatformCredential).toHaveBeenLastCalledWith("wes", { status: "ACTIVE" });
    fireEvent.click(rowOf("Ivy Invited").getByRole("button", { name: "Resend invite" }));
    expect(await screen.findByText(/Mail server refused/)).toBeVisible();
    expect(screen.getByLabelText("Enrollment link")).toHaveValue(
      "https://site.example/invitations/new",
    );
  });

  it("shows a server refusal, such as blocking the last admin", async () => {
    api.updatePlatformCredential.mockRejectedValue(new Error("Keep one active admin"));
    open("/platform/credentials");
    await screen.findByText("Ada Admin");
    fireEvent.click(rowOf("Ada Admin").getByRole("button", { name: "Block" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Keep one active admin");
  });

  it("sets a password with the existing rules and deletes after a confirm", async () => {
    api.updatePlatformCredential.mockRejectedValue(new Error("This is a superadmin login."));
    api.deletePlatformCredential.mockResolvedValue({
      membership_id: "ada",
      email: "ada@example.com",
      role: "COMPANY_ADMIN",
      status: "DELETED",
    });
    open("/platform/credentials");
    await screen.findByText("Ada Admin");
    fireEvent.click(rowOf("Ada Admin").getByRole("button", { name: "Edit user" }));
    const dialog = within(screen.getByRole("dialog"));
    const password = (value: string) => {
      fireEvent.change(dialog.getByLabelText("Password"), { target: { value } });
      fireEvent.change(dialog.getByLabelText("Confirm password"), { target: { value } });
      fireEvent.click(dialog.getByRole("button", { name: "Save changes" }));
    };
    password("Pass12!!");
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "Password must include at least three numbers.",
    );
    expect(api.updatePlatformCredential).not.toHaveBeenCalled();
    password("ValidPass-123!");
    expect(await dialog.findByText("This is a superadmin login.")).toBeVisible();
    expect(api.updatePlatformCredential).toHaveBeenCalledWith("ada", {
      display_name: "Ada Admin",
      email: "ada@example.com",
      role: "COMPANY_ADMIN",
      status: "ACTIVE",
      password: "ValidPass-123!",
    });

    fireEvent.click(dialog.getByRole("button", { name: "Delete user" }));
    expect(dialog.getByText(/any Excel timesheets/)).toBeVisible();
    expect(api.deletePlatformCredential).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Confirm delete" }));
    expect(await screen.findByText("Deleted credentials for ada@example.com.")).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("adds an admin for the filtered company", async () => {
    api.createPlatformCredential.mockResolvedValue({
      membership_id: "pat",
      email: "pat@example.com",
      role: "COMPANY_ADMIN",
      status: "INVITED",
      email_sent: true,
    });
    open("/platform/credentials?company=gft&new=1");
    const dialog = within(await screen.findByRole("dialog"));
    await waitFor(() => expect(dialog.getByLabelText("Company")).toHaveValue("gft"));
    fireEvent.change(dialog.getByLabelText("Full name"), { target: { value: "Pat User" } });
    fireEvent.change(dialog.getByLabelText("Email"), { target: { value: "pat@example.com" } });
    const temporary = dialog.getByLabelText("Temporary password (optional)");
    fireEvent.change(temporary, { target: { value: "Pass12!!" } });
    fireEvent.click(dialog.getByRole("button", { name: "Add user" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("at least three numbers");
    fireEvent.change(temporary, { target: { value: "" } });
    fireEvent.click(dialog.getByRole("button", { name: "Add user" }));
    expect(
      await screen.findByText("Credential created for pat@example.com; invitation email sent."),
    ).toBeVisible();
    expect(api.createPlatformCredential).toHaveBeenCalledWith({
      tenant_slug: "gft",
      email: "pat@example.com",
      display_name: "Pat User",
      role: "COMPANY_ADMIN",
      password: undefined,
      send_invite: true,
    });
  });
});

describe("Company applications", () => {
  const queue = [
    application("wait", "Waiting LLC", { trading_name: "Waiting" }),
    application("appr", "Approved LLC", {
      status: "APPROVED",
      tenant_id: "tenant-appr",
      tenant_status: "APPROVED",
    }),
    application("live", "Live LLC", { status: "APPROVED", tenant_status: "ACTIVE" }),
    application("rej", "Rejected LLC", { status: "REJECTED", decision_reason: "Duplicate" }),
  ];

  it("filters by status with counts and explains an empty queue", async () => {
    api.listApplications.mockResolvedValue(queue);
    const page = open("/platform/applications");
    await screen.findByText("Waiting LLC");
    const tabs = within(screen.getByRole("navigation", { name: "Application status" }));
    expect(tabs.getAllByRole("button").map((tab) => tab.textContent)).toEqual([
      "Waiting (1)",
      "Approved, not activated (1)",
      "Active (1)",
      "Rejected (1)",
      "All (4)",
    ]);
    expect(shownPeople()).toEqual(["Waiting LLC"]);
    fireEvent.click(tabs.getByRole("button", { name: "Rejected (1)" }));
    expect(shownPeople()).toEqual(["Rejected LLC"]);
    fireEvent.click(tabs.getByRole("button", { name: "All (4)" }));
    expect(shownPeople()).toHaveLength(4);
    page.unmount();

    api.listApplications.mockResolvedValue([]);
    open("/platform/applications");
    expect(await screen.findByText("No applications have been submitted.")).toBeVisible();
  });

  it.each([
    ["Approve", "approve"],
    ["Reject", "reject"],
  ])("opens the full application and needs a reason to %s", async (label, action) => {
    api.listApplications.mockResolvedValue(queue);
    api.decideApplication.mockResolvedValue({});
    open("/platform/applications");
    fireEvent.click(await screen.findByRole("link", { name: "Waiting LLC" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Waiting LLC");
    for (const text of ["12-3456712", "100 Example Avenue", "12207", "wait@pending.example"]) {
      expect(screen.getByText(text)).toBeVisible();
    }
    expect(screen.getByText("United States (US), Canada (CA)")).toBeVisible();
    const button = screen.getByRole("button", { name: label });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: " ok " } });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "EIN checked " } });
    fireEvent.click(button);
    await waitFor(() =>
      expect(api.decideApplication).toHaveBeenCalledWith("wait", action, "EIN checked"),
    );
  });

  it("activates and shows the link when the invitation email fails", async () => {
    api.listApplications.mockResolvedValue(queue);
    api.activateTenant.mockResolvedValue({
      tenant: { status: "ACTIVE" },
      invitation_preview: null,
      invite_url: "https://site.example/invitations/first",
      email_sent: false,
      email_error: "Mail server refused",
    });
    open("/platform/applications/appr?status=APPROVED");
    fireEvent.click(await screen.findByRole("button", { name: "Activate and send invite" }));
    expect(await screen.findByLabelText("Enrollment link")).toHaveValue(
      "https://site.example/invitations/first",
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Mail server refused");
    expect(api.activateTenant).toHaveBeenCalledWith("tenant-appr");
    expect(screen.getByRole("link", { name: "Back to Company applications" })).toHaveAttribute(
      "href",
      "/platform/applications?status=APPROVED",
    );
  });

  it("confirms before clearing and returns to the queue", async () => {
    api.listApplications.mockResolvedValue(queue);
    api.clearApplication.mockResolvedValue({});
    open("/platform/applications/rej?status=REJECTED");
    expect(await screen.findByText("Duplicate")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear rejected" }));
    expect(api.clearApplication).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm clear" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Rejected/ })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
    expect(api.clearApplication).toHaveBeenCalledWith("rej");
  });

  it("explains a link to an application that was cleared", async () => {
    open("/platform/applications/gone");
    expect(await screen.findByText("This application is no longer in the queue.")).toBeVisible();
  });
});

describe("people and timesheets", () => {
  beforeEach(() => {
    api.listPlatformInhouseStudents.mockResolvedValue([
      person("ina", "Ina House", {
        timesheets: [
          sheet("ina-new", "12/28/2026", "01/03/2027"),
          sheet("ina-old", "12/21/2026", "12/27/2026"),
        ],
      }),
      person("stu", "Stu Dent", {
        workforce_type: "STUDENT",
        tenant_slug: "gft",
        tenant_name: "GFT",
        timesheets: [sheet("stu-old", "12/21/2026", "12/27/2026")],
      }),
      person("nia", "Nia New", { workforce_type: "STUDENT" }),
    ]);
  });

  it("lists only people, filtered by type, company and search", async () => {
    open("/platform/inhouse-students?company=example");
    await screen.findByText("Ina House");
    expect(shownPeople()).toEqual(["Ina House", "Nia New"]);
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "STUDENT" } });
    expect(shownPeople()).toEqual(["Nia New"]);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    fireEvent.change(screen.getByLabelText("Search people"), { target: { value: "stu@" } });
    expect(shownPeople()).toEqual(["Stu Dent"]);
    expect(screen.queryByText(/template|uploaded/i)).not.toBeInTheDocument();
  });

  it("filters uploads by period, type and company and lists who is missing", async () => {
    open("/platform/timesheets");
    await screen.findByText("ina-new.xlsx");
    expect(shownPeople()).toEqual(["Ina House", "Ina House", "Stu Dent"]);
    expect(rowOf("ina-new.xlsx").getByText("7.5")).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "No timesheet uploaded yet" })).getByText("Nia New"),
    ).toBeVisible();
    fireEvent.change(screen.getByLabelText("Period"), {
      target: { value: "12/28/2026-01/03/2027" },
    });
    expect(shownPeople()).toEqual(["Ina House"]);
    expect(
      within(screen.getByRole("region", { name: "No timesheet for this period" }))
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Stu Dent", "Nia New"]);
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Company"), { target: { value: "gft" } });
    expect(shownPeople()).toEqual(["Stu Dent"]);
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "INHOUSE" } });
    expect(screen.getByText("No uploaded timesheet matches these filters.")).toBeVisible();
  });

  it("shows the scanned entries and downloads the file", async () => {
    api.downloadPlatformExcelTimesheet.mockResolvedValue(undefined);
    open("/platform/timesheets?person=stu");
    await screen.findByText("stu-old.xlsx");
    expect(screen.queryByText("Payroll")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "View entries" }));
    expect(screen.getByText("Payroll")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() =>
      expect(api.downloadPlatformExcelTimesheet).toHaveBeenCalledWith("stu-old", "stu-old.xlsx"),
    );
  });

  it("explains a link to a person who was removed", async () => {
    open("/platform/timesheets?person=gone");
    expect(await screen.findByText("This person is no longer listed.")).toBeVisible();
    fireEvent.click(screen.getByRole("link", { name: "Show everyone" }));
    expect(await screen.findByText("stu-old.xlsx")).toBeVisible();
  });
});
