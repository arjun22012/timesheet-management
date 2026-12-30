import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { permissionsForSession, type AuthSession } from "./authSession";
import { DocumentRepository } from "./Documents";
import { Employee360 } from "./Employee360";
import { MappingPage } from "./Operations";
import { canReadPrivateDetails, PRIVATE_DETAILS_NOTE } from "./privateDetails";
import { Profile } from "./Profile";
import { ProfileVault } from "./ProfileVault";
import { Workforce } from "./Workforce";

const authState = vi.hoisted(() => ({ session: null as AuthSession | null }));

vi.mock("./auth", () => ({
  useAuth: () => ({ session: authState.session, logout: vi.fn() }),
}));

const api = vi.hoisted(() => {
  const names = [
    "listWorkers",
    "listProjects",
    "listClients",
    "listImplementations",
    "listVendors",
    "listStaff",
    "listTenantRoles",
    "listTimesheetAssignments",
    "listClientWorkerAssociations",
    "listEntityMappings",
    "listPartyLinksForProject",
    "listVaultDocuments",
    "listRepositoryDocuments",
    "listDocumentCategories",
    "listRetentionPolicies",
    "listDisposalJobs",
    "listDocumentVersions",
    "listExtractionJobs",
    "listMemberships",
    "getWorkerPrivate",
    "getStaffUserProfile",
    "updateStaffUserProfile",
    "updateWorker",
    "assignWorker",
    "fetchVaultDocumentBlob",
    "downloadVaultDocument",
    "downloadRepositoryDocument",
  ];
  return Object.fromEntries(names.map((name) => [name, vi.fn()])) as Record<
    string,
    ReturnType<typeof vi.fn>
  >;
});

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return { ...actual, ...api };
});

const worker = {
  id: "worker-1",
  employee_number: "EMP100",
  legal_first_name: "Avery",
  legal_last_name: "Engineer",
  preferred_name: "Avery",
  work_email: "avery@example.com",
  phone: "+12125550100",
  technology_skills: ["Python"],
  university: "",
  status: "ACTIVE",
};

const privateDetails = {
  worker_id: "worker-1",
  address_line1: "40 Private Street",
  city: "Austin",
  region: "TX",
  postal_code: "78701",
  country: "US",
  passport_number: "P123456",
  passport_expiry_date: "2031-05-01",
  visa_status: "H-1B",
  visa_expiry_date: "2028-12-31",
  version: 1,
};

function sessionFor(role: string, permissions: string[] = []): AuthSession {
  return {
    email: "viewer@example.com",
    displayName: "Viewer",
    persona: "company_admin",
    tenantSlug: "gft",
    membershipRole: role,
    permissions,
    isPlatformAdmin: false,
    accessToken: "token",
  };
}

function show(node: ReactNode, path = "/") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  for (const [name, mock] of Object.entries(api)) {
    mock.mockReset();
    mock.mockResolvedValue(name.startsWith("list") ? [] : {});
  }
  api.listWorkers.mockResolvedValue([worker]);
  api.getWorkerPrivate.mockResolvedValue(privateDetails);
  api.updateWorker.mockResolvedValue(worker);
});

describe("private details permission", () => {
  it("is on for Company Admin and Compliance Manager, and off for Operations", () => {
    expect(canReadPrivateDetails(sessionFor("COMPANY_ADMIN"))).toBe(true);
    expect(canReadPrivateDetails(sessionFor("COMPLIANCE_MANAGER"))).toBe(true);
    expect(canReadPrivateDetails(sessionFor("OPERATIONS_MANAGER"))).toBe(false);
    expect(permissionsForSession(sessionFor("OPERATIONS_MANAGER")).has("workforce.manage")).toBe(
      true,
    );
  });

  it("follows the ticked permission for a custom role", () => {
    const wide = ["workforce.read", "workforce.manage", "documents.verify"];
    expect(canReadPrivateDetails(sessionFor("CUSTOM", wide))).toBe(false);
    expect(
      canReadPrivateDetails(sessionFor("CUSTOM", [...wide, "workforce.private.read"])),
    ).toBe(true);
  });
});

describe("assignment forms", () => {
  async function pickWorker() {
    const select = await waitFor(() => {
      const option = screen.getByText(/Avery Engineer \(EMP100\)/, { selector: "option" });
      return option.closest("select")!;
    });
    fireEvent.change(select, { target: { value: "worker-1" } });
  }

  it("lets Operations type the end date without asking for private details", async () => {
    authState.session = sessionFor("OPERATIONS_MANAGER");
    show(<MappingPage />, "/operations/mapping?feature=assign");
    await pickWorker();
    expect(await screen.findByText(/Enter the end date by hand/)).toBeVisible();
    const endDate = screen.getByLabelText("End date");
    expect(endDate).toHaveValue("");
    fireEvent.change(endDate, { target: { value: "2027-06-30" } });
    expect(endDate).toHaveValue("2027-06-30");
    expect(api.getWorkerPrivate).not.toHaveBeenCalled();
  });

  it("still fills the end date from the visa for a Company Admin", async () => {
    authState.session = sessionFor("COMPANY_ADMIN");
    show(<MappingPage />, "/operations/mapping?feature=assign");
    await pickWorker();
    await waitFor(() =>
      expect(screen.getByLabelText(/End date \(from visa expiry/)).toHaveValue("2028-12-31"),
    );
  });

  it("works the same way on the Workforce page", async () => {
    authState.session = sessionFor("OPERATIONS_MANAGER");
    show(
      <Routes>
        <Route path="/workforce/*" element={<Workforce />} />
      </Routes>,
      "/workforce/employees",
    );
    fireEvent.click(await screen.findByLabelText("Project allocation"));
    await pickWorker();
    expect(await screen.findByText(/Enter the end date by hand/)).toBeVisible();
    expect(screen.getByLabelText("End date")).toHaveValue("");
    expect(api.getWorkerPrivate).not.toHaveBeenCalled();
  });
});

describe("Employee 360", () => {
  it("saves public details for Operations and never sends the hidden ones", async () => {
    authState.session = sessionFor("OPERATIONS_MANAGER");
    show(<Employee360 />);
    const row = await screen.findByText("Avery Engineer");
    const open =
      row.closest("button") ?? screen.getAllByRole("button", { name: /view|open|manage|360/i })[0];
    fireEvent.click(open);
    expect(await screen.findByText(PRIVATE_DETAILS_NOTE)).toBeVisible();
    expect(screen.queryByLabelText("Passport number")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Address line 1")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Preferred name"), { target: { value: "Ave" } });
    fireEvent.click(screen.getByRole("button", { name: "Save employee details" }));
    await waitFor(() => expect(api.updateWorker).toHaveBeenCalled());
    const payload = api.updateWorker.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.preferred_name).toBe("Ave");
    for (const key of ["passport_number", "visa_status", "city", "address_line1", "region"]) {
      expect(payload).not.toHaveProperty(key);
    }
    expect(api.getWorkerPrivate).not.toHaveBeenCalled();
  });
});

describe("restricted files", () => {
  const vaultRow = {
    membership_id: "member-1",
    detected_mime: "application/octet-stream",
    byte_size: 10,
    uploaded_at: "2026-12-01T00:00:00Z",
    uploaded_by: "user-1",
    uploaded_by_name: "Admin",
  };

  it("explains hidden identity files in the vault and keeps other files open", async () => {
    authState.session = sessionFor("CUSTOM", ["users.manage"]);
    const hidden = [
      "Passport",
      "Visa copy",
      "Photo ID (Driving license / State ID)",
      "I9",
      "Work authorization",
    ];
    api.listVaultDocuments.mockResolvedValue([
      ...hidden.map((type) => ({
        ...vaultRow,
        id: type,
        document_type: type,
        original_filename: type,
        expiry_date: null,
        restricted: true,
      })),
      {
        ...vaultRow,
        id: "resume",
        document_type: "Resume",
        original_filename: "resume.pdf",
        detected_mime: "application/pdf",
        expiry_date: null,
        restricted: false,
      },
    ]);
    api.fetchVaultDocumentBlob.mockRejectedValue(new Error("Preview unavailable"));
    show(
      <ProfileVault
        membershipId="member-1"
        canUpload
        uploadedByName="Admin"
        ready
        addOpen={false}
        onAddOpenChange={() => {}}
      />,
    );
    expect(await screen.findByText(PRIVATE_DETAILS_NOTE)).toBeVisible();
    for (const word of ["photo ID", "I9", "work authorization"]) {
      expect(PRIVATE_DETAILS_NOTE).toContain(word);
    }
    expect(screen.getAllByText("Hidden for your role")).toHaveLength(hidden.length);
    expect(screen.getAllByRole("button", { name: "Download" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /^Preview / })).toHaveLength(1);
    await waitFor(() => expect(api.fetchVaultDocumentBlob).toHaveBeenCalled());
    const opened = api.fetchVaultDocumentBlob.mock.calls.map((call) => call[1]);
    expect(new Set(opened)).toEqual(new Set(["resume"]));
  });

  it("hides the home address and leaves it out when saving", async () => {
    authState.session = sessionFor("CUSTOM", ["users.manage"]);
    const profile = {
      linked: true,
      user_id: "user-1",
      preferred_name: "Casey",
      legal_first_name: "Casey",
      legal_last_name: "Worker",
      employee_number: "C200",
      status: "ACTIVE",
      phone: "555-0100",
      can_edit: true,
      address_hidden: true,
    };
    api.getStaffUserProfile.mockResolvedValue(profile);
    api.updateStaffUserProfile.mockResolvedValue(profile);
    show(<Profile />, "/profile?membership=member-1");
    expect(await screen.findByText(PRIVATE_DETAILS_NOTE)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.queryByLabelText("City")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(api.updateStaffUserProfile).toHaveBeenCalled());
    const payload = api.updateStaffUserProfile.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.phone).toBe("555-0100");
    expect(payload).not.toHaveProperty("city");
    expect(payload).not.toHaveProperty("address_line1");
  });

  it("explains a hidden passport in the repository without a failing request", async () => {
    authState.session = sessionFor("OPERATIONS_MANAGER");
    api.listRepositoryDocuments.mockResolvedValue([
      {
        id: "passport",
        category_id: null,
        retention_policy_id: null,
        document_type: "PASSPORT",
        title: "Passport scan",
        description: null,
        status: "PENDING_REVIEW",
        expiration_date: null,
        metadata_json: {},
        current_version_id: null,
        uploaded_at: "2026-12-01T00:00:00Z",
        restricted: true,
      },
    ]);
    show(<DocumentRepository />);
    expect(await screen.findByText("File hidden for your role")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Download" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(await screen.findByText(PRIVATE_DETAILS_NOTE)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Govern" }));
    await waitFor(() => expect(api.listExtractionJobs).toHaveBeenCalled());
    expect(api.listDocumentVersions).not.toHaveBeenCalled();
  });
});
