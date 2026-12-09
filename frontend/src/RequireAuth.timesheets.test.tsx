import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import { AuthProvider, RequireAuth } from "./auth";
import { clearAuthSession, setAuthSession } from "./authSession";

function testAccessToken(hoursValid = 12): string {
  const payload = btoa(
    JSON.stringify({
      email: "padma@example.com",
      exp: Math.floor(Date.now() / 1000) + hoursValid * 3600,
    }),
  )
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `${payload}.testdsig`;
}

function renderTimesheetsGate() {
  return render(
    <MemoryRouter initialEntries={["/timesheets?sheet=sheet-1"]}>
      <AuthProvider>
        <Routes>
          <Route path="/home" element={<div>Home redirect</div>} />
          <Route
            path="/timesheets"
            element={
              <RequireAuth
                personas={["company_admin", "employee", "timesheet_reviewer"]}
                roles={[
                  "COMPANY_ADMIN",
                  "OPERATIONS_MANAGER",
                  "WORKER",
                  "CLIENT_REVIEWER",
                  "TIMESHEET_APPROVER",
                ]}
              >
                <div>Timesheets allowed</div>
              </RequireAuth>
            }
          />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe("RequireAuth timesheets custom EMP (MTWO-80)", () => {
  beforeEach(() => {
    clearAuthSession();
  });

  it("allows fill-only EMP employee persona onto /timesheets", () => {
    setAuthSession({
      email: "padma@example.com",
      displayName: "Padma",
      persona: "employee",
      tenantSlug: "gft",
      membershipRole: "EMP",
      permissions: ["company.read", "notifications.read", "timesheets.fill", "timesheets.read"],
      isPlatformAdmin: false,
      accessToken: testAccessToken(),
    });
    renderTimesheetsGate();
    expect(screen.getByText("Timesheets allowed")).toBeInTheDocument();
    expect(screen.queryByText("Home redirect")).not.toBeInTheDocument();
  });
});
