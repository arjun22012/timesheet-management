import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ExcelTemplateCard } from "./PlatformTimesheets";
import { ProfileVault } from "./ProfileVault";

/** 9:30 PM on 12/29 in New York; already 12/30 in UTC and India. */
const EVENING = "2026-12-30T02:30:00Z";

const api = vi.hoisted(() => ({
  getPlatformExcelTemplate: vi.fn(),
  listVaultDocuments: vi.fn(),
  fetchVaultDocumentBlob: vi.fn(),
}));

vi.mock("./api", async () => ({
  ...(await vi.importActual<typeof import("./api")>("./api")),
  ...api,
}));

function show(element: ReactElement, path = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{element}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const vaultDocument = {
  id: "passport",
  membership_id: "mem",
  document_type: "Passport",
  original_filename: "test.txt",
  detected_mime: "text/plain",
  byte_size: 1,
  expiry_date: "2030-12-31",
  uploaded_at: EVENING,
  uploaded_by: "admin",
  uploaded_by_name: "Test Admin",
};

describe("one upload shows one date everywhere", () => {
  beforeEach(() => {
    for (const mock of Object.values(api)) mock.mockReset().mockResolvedValue([]);
    api.fetchVaultDocumentBlob.mockResolvedValue({ blob: new Blob(["x"]), mime: "text/plain" });
    URL.createObjectURL = vi.fn(() => "blob:test");
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("on the template card", async () => {
    api.getPlatformExcelTemplate.mockResolvedValue({
      id: "template",
      original_filename: "template.xlsx",
      uploaded_at: EVENING,
      byte_size: 1,
    });
    show(<ExcelTemplateCard />);
    expect(await screen.findByText(/Current template: template\.xlsx/)).toHaveTextContent(
      "Current template: template.xlsx (12/29/2026). A new upload replaces it.",
    );
  });

  it("in the document list, without moving the expiry date", async () => {
    api.listVaultDocuments.mockResolvedValue([
      vaultDocument,
      { ...vaultDocument, id: "resume", document_type: "Resume", expiry_date: null },
    ]);
    show(
      <ProfileVault canUpload={false} uploadedByName="" ready addOpen={false} onAddOpenChange={vi.fn()} />,
    );
    const passport = (await screen.findByText("Passport")).closest("tr")!;
    expect(within(passport).getByText("12/29/2026")).toBeVisible();
    expect(within(passport).getByText("12/31/2030")).toBeVisible();
    const resume = screen.getByText("Resume").closest("tr")!;
    expect(within(resume).getByText("12/29/2026")).toBeVisible();
    expect(within(resume).getByText("—")).toBeVisible();
  });

  it("in Add document", () => {
    vi.useFakeTimers({ now: new Date(EVENING), toFake: ["Date"] });
    show(<ProfileVault canUpload uploadedByName="Test Admin" ready addOpen onAddOpenChange={vi.fn()} />);
    expect(screen.getByLabelText("Date uploaded")).toHaveValue("12/29/2026");
  });
});
