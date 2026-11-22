import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import * as api from "./api";

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    listApplications: vi.fn(),
    activateTenant: vi.fn(),
    decideApplication: vi.fn(),
  };
});

function renderApp(path = "/") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("company onboarding", () => {
  it("renders searchable locale dropdown defaults", () => {
    renderApp("/");

    expect(screen.getByRole("heading", { name: "Build your workforce workspace" })).toBeVisible();
    expect(screen.getByLabelText("Legal company name")).toBeVisible();
    expect(screen.getByRole("button", { name: "Jurisdiction: United Kingdom (GB)" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Country: United Kingdom (GB)" })).toBeVisible();
    expect(screen.getByRole("button", { name: "IANA timezone: Europe/London" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Locale: English (United Kingdom) — en-GB" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Currency: British Pound (GBP)" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Remove United Kingdom (GB)" })).toBeVisible();
    expect(screen.getByLabelText("Filter Operating countries")).toBeVisible();
    expect(screen.getByRole("button", { name: "Submit for review" })).toBeEnabled();
    expect(screen.getByRole("link", { name: "Operations" })).toHaveAttribute(
      "href",
      "/operations",
    );
    expect(screen.getByRole("link", { name: "Workforce" })).toHaveAttribute(
      "href",
      "/workforce",
    );
  });
});

describe("platform activate refresh", () => {
  beforeEach(() => {
    vi.mocked(api.listApplications).mockReset();
    vi.mocked(api.activateTenant).mockReset();
  });

  it("shows ACTIVE status after activate without requiring a reload", async () => {
    const application: api.CompanyApplication = {
      id: "app-1",
      legal_name: "Activate Co",
      trading_name: "Activate Co",
      admin_name: "Ada Admin",
      admin_email: "ada@acme.co.uk",
      jurisdiction: "GB",
      status: "APPROVED",
      decision_reason: "Verified",
      tenant_id: "tenant-1",
      tenant_status: "APPROVED",
      created_at: "2026-01-01T00:00:00Z",
    };

    vi.mocked(api.listApplications)
      .mockResolvedValueOnce([application])
      .mockResolvedValueOnce([{ ...application, tenant_status: "ACTIVE" }]);
    vi.mocked(api.activateTenant).mockResolvedValue({
      tenant: {
        id: "tenant-1",
        slug: "activate-co",
        legal_name: "Activate Co",
        display_name: "Activate Co",
        status: "ACTIVE",
        timezone: "Europe/London",
        locale: "en-GB",
        currency: "GBP",
      },
      invitation_preview: "var/mail/invite.eml",
    });

    renderApp("/platform");

    expect(await screen.findByRole("button", { name: "Activate and send invite" })).toBeEnabled();
    expect(screen.getByText("APPROVED")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Activate and send invite" }));

    await waitFor(() => {
      expect(screen.getByText("ACTIVE")).toBeVisible();
    });
    expect(screen.queryByRole("button", { name: "Activate and send invite" })).not.toBeInTheDocument();
    expect(screen.getByText(/Activated/)).toBeVisible();
    expect(screen.getByText(/var\/mail\/invite\.eml/)).toBeVisible();
    expect(api.activateTenant).toHaveBeenCalledWith("tenant-1");
  });
});
