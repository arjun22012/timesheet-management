import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthProvider } from "./auth";
import { clearAuthSession, setAuthSession } from "./authSession";
import { StaffChrome } from "./StaffChrome";
import * as api from "./api";

function testAccessToken(hoursValid = 12): string {
  const payload = btoa(
    JSON.stringify({
      email: "ops@example.com",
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
    listMemberships: vi.fn().mockResolvedValue([]),
  };
});

function renderChrome(path = "/home") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <StaffChrome>
            <Routes>
              <Route path="/home" element={<h1>Home</h1>} />
              <Route path="/operations/clients" element={<h1>Clients</h1>} />
              <Route path="/operations/vendors" element={<h1>Vendors</h1>} />
              <Route path="/operations/implementations" element={<h1>Implementations</h1>} />
              <Route path="/operations/mapping" element={<h1>Mapping</h1>} />
            </Routes>
          </StaffChrome>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Customer flyout", () => {
  beforeEach(() => {
    clearAuthSession();
    vi.mocked(api.getUnreadNotificationCount).mockResolvedValue({ unread: 0 });
    setAuthSession({
      email: "ops@example.com",
      displayName: "Ops",
      persona: "company_admin",
      tenantSlug: "gft",
      membershipRole: "COMPANY_ADMIN",
      permissions: [
        "operations.clients",
        "operations.vendors",
        "operations.implementations",
        "operations.mapping",
      ],
      isPlatformAdmin: false,
      accessToken: testAccessToken(),
    });
  });

  it("closes after choosing Client and does not stay open on the Clients page", async () => {
    renderChrome("/home");
    const customer = await screen.findByRole("button", { name: "Customer" });
    fireEvent.mouseEnter(customer.parentElement!);
    fireEvent.click(customer);

    expect(screen.getByRole("link", { name: "Client" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Vendor" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Implementation" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Mapping" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Client" })).not.toHaveAttribute("title");
    expect(screen.getByRole("link", { name: "Vendor" })).not.toHaveAttribute("title");
    expect(screen.getByRole("link", { name: "Implementation" })).not.toHaveAttribute("title");
    expect(screen.getByRole("link", { name: "Mapping" })).not.toHaveAttribute("title");
    expect(customer).not.toHaveAttribute("title");

    fireEvent.click(screen.getByRole("link", { name: "Client" }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Clients" })).toBeVisible();
    });
    const menu = customer.parentElement!;
    expect(menu.className).toContain("is-dismissed");
    expect(menu.className).not.toContain("is-open");
    expect(customer).toHaveAttribute("aria-expanded", "false");
  });
});
