import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthProvider } from "./auth";
import { clearAuthSession, setAuthSession } from "./authSession";
import { StaffChrome } from "./StaffChrome";
import * as api from "./api";

function testAccessToken(hoursValid = 12): string {
  const payload = btoa(
    JSON.stringify({
      email: "consultant@example.com",
      exp: Math.floor(Date.now() / 1000) + hoursValid * 3600,
    }),
  )
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `${payload}.testdsig`;
}

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    getUnreadNotificationCount: vi.fn().mockResolvedValue({ unread: 0 }),
    listMemberships: vi.fn(),
  };
});

describe("Consultant company alias in the header", () => {
  beforeEach(() => {
    clearAuthSession();
    vi.mocked(api.getUnreadNotificationCount).mockResolvedValue({ unread: 0 });
    vi.mocked(api.listMemberships).mockResolvedValue([
      {
        tenant_id: "tenant-1",
        tenant_slug: "ein-123456789",
        tenant_name: "GFT",
        role: "CON",
        status: "ACTIVE",
      },
    ]);
    setAuthSession({
      email: "consultant@example.com",
      displayName: "Casey Consultant",
      persona: "employee",
      tenantSlug: "ein-123456789",
      membershipRole: "CON",
      permissions: ["timesheets.fill", "timesheets.read"],
      isPlatformAdmin: false,
      accessToken: testAccessToken(),
    });
  });

  it("shows the alias in the center and the company chip, not the EIN slug", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/home"]}>
          <AuthProvider>
            <StaffChrome>
              <Routes>
                <Route path="/home" element={<h1>Home</h1>} />
              </Routes>
            </StaffChrome>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(document.querySelector(".staff-tenant-badge")?.textContent).toBe("GFT");
      expect(document.querySelector(".tenant-chip strong")?.textContent).toBe("GFT");
    });
    expect(screen.queryByText("EIN-123456789")).not.toBeInTheDocument();
    expect(screen.queryByText("ein-123456789")).not.toBeInTheDocument();
  });
});
