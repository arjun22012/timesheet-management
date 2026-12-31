import type { StaffMember } from "./api";
import { showsWorkforceType } from "./workforceTypes";

export const SHARED_KIND_OPTIONS = [
  { value: "EMPLOYEE", label: "Employee" },
  { value: "CONSULTANT", label: "Consultant" },
  { value: "INHOUSE", label: "Inhouse employee" },
] as const;

export type SharedKind = (typeof SHARED_KIND_OPTIONS)[number]["value"];

export const HR_STATUS_OPTIONS = [
  { value: "ACTIVE", label: "Active" },
  { value: "INVITED", label: "Pending invitation" },
] as const;

type SignIn = Pick<
  StaffMember,
  "role" | "role_code" | "role_label" | "permissions" | "workforce_type" | "status"
>;

function roleCode(member: SignIn): string {
  return (member.role_code || member.role || "").trim().toUpperCase();
}

function roleLabel(member: SignIn): string {
  return (member.role_label || member.role || "").toLowerCase();
}

export function isStudentSignIn(member: SignIn): boolean {
  return (member.workforce_type || "").toUpperCase() === "STUDENT";
}

export function isHrPerson(member: SignIn): boolean {
  const code = roleCode(member);
  if (code === "COMPANY_ADMIN") return true;
  const label = roleLabel(member);
  return code === "HR" || /\bhr\b/.test(code.toLowerCase()) || /\bhr\b/.test(label) || /human resources/.test(label);
}

function isEmployeeRole(member: SignIn): boolean {
  const code = roleCode(member);
  if (!code) return false;
  return showsWorkforceType(code, [
    {
      code,
      display_name: member.role_label || "",
      is_elevated: code === "COMPANY_ADMIN" || code === "OPERATIONS_MANAGER",
      permissions: member.permissions ?? [],
    },
  ]);
}

export function usersTableOf(member: SignIn): "hr" | "shared" | null {
  if (isStudentSignIn(member)) return null;
  if (isHrPerson(member)) return "hr";
  if ((member.workforce_type || "").toUpperCase() === "INHOUSE") return "shared";
  if (isEmployeeRole(member)) return "shared";
  return "hr";
}

export function sharedKind(member: SignIn): SharedKind | null {
  if (usersTableOf(member) !== "shared") return null;
  if ((member.workforce_type || "").toUpperCase() === "INHOUSE") return "INHOUSE";
  const code = roleCode(member);
  const label = roleLabel(member);
  if (
    code === "CONSULTANT" ||
    code === "CON" ||
    code === "PERMANENT_CONSULTANT" ||
    /\bconsultant\b/.test(label)
  ) {
    return "CONSULTANT";
  }
  return "EMPLOYEE";
}

export function hrRoleKind(member: SignIn): "COMPANY_ADMIN" | "HR" | "OFFICE" {
  if (roleCode(member) === "COMPANY_ADMIN") return "COMPANY_ADMIN";
  if (isHrPerson(member)) return "HR";
  return "OFFICE";
}

export function matchesSharedKind(member: SignIn, kind: string): boolean {
  return !kind || sharedKind(member) === kind;
}

export function matchesHrStatus(member: SignIn, status: string): boolean {
  if (!status) return true;
  return (member.status || "").toUpperCase() === status;
}

export function matchesUsersRole(member: SignIn, role: string): boolean {
  return !role || roleCode(member) === role.trim().toUpperCase();
}

export function usersRoleOptions(
  members: SignIn[],
  roles?: Array<{ code: string; display_name: string; is_active: boolean }>,
): Array<{ value: string; label: string }> {
  const options = new Map<string, string>();
  for (const role of roles ?? []) {
    if (!role.is_active) continue;
    const code = role.code.trim().toUpperCase();
    if (!code) continue;
    options.set(code, role.display_name || code);
  }
  for (const member of members) {
    if (usersTableOf(member) === null) continue;
    const code = roleCode(member);
    if (!code || options.has(code)) continue;
    options.set(code, member.role_label || member.role || code);
  }
  return [...options.entries()]
    .sort((left, right) => left[1].localeCompare(right[1], "en-US", { sensitivity: "base" }))
    .map(([value, label]) => ({ value, label }));
}
