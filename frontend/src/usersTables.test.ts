import { describe, expect, it } from "vitest";

import {
  hrRoleKind,
  matchesSharedKind,
  sharedKind,
  usersTableOf,
} from "./usersTables";

const person = (
  role: string,
  type: string,
  label: string,
  permissions: string[] = ["timesheets.fill"],
) => ({
  role,
  role_code: role,
  role_label: label,
  permissions,
  workforce_type: type,
  status: "ACTIVE",
});

describe("Users tables", () => {
  it("puts company admins and HR on the HR table", () => {
    expect(usersTableOf(person("COMPANY_ADMIN", "CLIENT", "Company Administrator", ["users.manage"]))).toBe(
      "hr",
    );
    expect(usersTableOf(person("HR", "CLIENT", "Human Resources", ["users.manage"]))).toBe("hr");
    expect(hrRoleKind(person("COMPANY_ADMIN", "CLIENT", "Company Administrator", ["users.manage"]))).toBe(
      "COMPANY_ADMIN",
    );
    expect(hrRoleKind(person("HR_LEAD", "CLIENT", "HR lead", ["users.manage"]))).toBe("HR");
  });

  it("puts employees, consultants and inhouse employees on the shared table", () => {
    expect(sharedKind(person("EMPLOYEE", "CLIENT", "Employee"))).toBe("EMPLOYEE");
    expect(sharedKind(person("CON", "CLIENT", "Consultant"))).toBe("CONSULTANT");
    expect(sharedKind(person("CON", "INHOUSE", "Consultant"))).toBe("INHOUSE");
    expect(matchesSharedKind(person("CON", "CLIENT", "Consultant"), "CONSULTANT")).toBe(true);
    expect(matchesSharedKind(person("CON", "CLIENT", "Consultant"), "EMPLOYEE")).toBe(false);
  });

  it("keeps students off both Users tables", () => {
    expect(usersTableOf(person("CON", "STUDENT", "Consultant"))).toBeNull();
    expect(sharedKind(person("CON", "STUDENT", "Consultant"))).toBeNull();
  });

  it("keeps other office roles on the HR table so they stay manageable", () => {
    expect(usersTableOf(person("ACCOUNTANT", "CLIENT", "Accountant", ["accounts.read"]))).toBe("hr");
    expect(usersTableOf(person("OPERATIONS_MANAGER", "CLIENT", "Operations Manager", []))).toBe("hr");
    expect(hrRoleKind(person("OPERATIONS_MANAGER", "CLIENT", "Operations Manager", []))).toBe("OFFICE");
  });
});
