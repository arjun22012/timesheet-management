export const WORKFORCE_TYPE_OPTIONS = [
  { value: "INHOUSE", label: "Inhouse" },
  { value: "STUDENT", label: "Student" },
  { value: "CLIENT", label: "Client" },
] as const;

/** Company invite Type. Students are invited only by the superadmin. */
export const COMPANY_INVITE_TYPE_OPTIONS = [
  { value: "CLIENT", label: "Client" },
  { value: "INHOUSE", label: "Inhouse employee" },
] as const;

/** Company list Type. Students are independent of the company. */
export const COMPANY_LIST_TYPE_OPTIONS = [
  { value: "INHOUSE", label: "Inhouse" },
  { value: "CLIENT", label: "Client" },
] as const;

export type WorkforceType = (typeof WORKFORCE_TYPE_OPTIONS)[number]["value"];

export function workforceTypeLabel(value: string | null | undefined): string {
  const code = (value || "CLIENT").toUpperCase();
  return WORKFORCE_TYPE_OPTIONS.find((option) => option.value === code)?.label ?? code;
}

const EMPLOYEE_ROLE_CODES = new Set([
  "WORKER",
  "CONSULTANT",
  "CON",
  "PERMANENT_CONSULTANT",
  "CLIENT_WORKER",
  "EMPLOYEE",
  "EMP",
]);

export function showsWorkforceType(
  roleCode: string,
  roles: Array<{ code: string; display_name: string; is_elevated: boolean; permissions: string[] }>,
): boolean {
  const code = roleCode.trim().toUpperCase();
  if (!code) return false;
  const match = roles.find((role) => role.code === code);
  if (match?.is_elevated) return false;
  if (EMPLOYEE_ROLE_CODES.has(code)) return true;
  const label = (match?.display_name || "").toLowerCase();
  if (/\b(consultant|employee|worker|student|inhouse)\b/.test(label)) return true;
  return Boolean(match?.permissions.some((item) => item.toLowerCase() === "timesheets.fill"));
}

export function usesExcelTimesheet(workforceType: string | null | undefined): boolean {
  const value = (workforceType || "CLIENT").toUpperCase();
  return value === "INHOUSE" || value === "STUDENT";
}
