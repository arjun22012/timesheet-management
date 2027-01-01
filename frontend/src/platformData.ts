import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";

import {
  listApplications,
  listPlatformCredentials,
  listPlatformInhouseStudents,
  listPlatformTenants,
  type CompanyApplication,
  type ExcelTimesheet,
  type InhouseStudent,
  type PlatformCredential,
  type PlatformTenant,
} from "./api";
import { formatTimestampDateUsa, savedMoment } from "./format";
import { showsWorkforceType, usesExcelTimesheet, WORKFORCE_TYPE_OPTIONS } from "./workforceTypes";

export const usePlatformTenants = () =>
  useQuery({ queryKey: ["platform-tenants"], queryFn: listPlatformTenants });

export const usePlatformCredentials = () =>
  useQuery({ queryKey: ["platform-credentials"], queryFn: listPlatformCredentials });

export const usePlatformApplications = () =>
  useQuery({ queryKey: ["platform", "applications"], queryFn: listApplications });

export const usePlatformPeople = () =>
  useQuery({
    queryKey: ["platform", "inhouse-students"],
    queryFn: listPlatformInhouseStudents,
    staleTime: 0,
  });

/** Filters kept in the address, so a filtered page can be linked and reloaded. */
export function useAddressFilters() {
  const [params, setParams] = useSearchParams();
  return {
    get: (name: string) => params.get(name) ?? "",
    set: (values: Record<string, string>) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [name, value] of Object.entries(values)) {
            if (value) next.set(name, value);
            else next.delete(name);
          }
          return next;
        },
        { replace: true },
      ),
  };
}

export function countLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export const ROLE_OPTIONS = [
  { value: "COMPANY_ADMIN", label: "Company Administrator" },
  { value: "OPERATIONS_MANAGER", label: "Operations Manager" },
];

export const ELEVATED_ROLES: ReadonlySet<string> = new Set(
  ROLE_OPTIONS.map((option) => option.value),
);

export function formatRole(role: string): string {
  return (
    ROLE_OPTIONS.find((option) => option.value === role)?.label ??
    role
      .split("_")
      .map((part) => part.charAt(0) + part.slice(1).toLowerCase())
      .join(" ")
  );
}

/** An invited person whose link has ended or is gone. An older server sends no date: unknown. */
export function needsNewInvite(row: PlatformCredential): boolean {
  if (row.status !== "INVITED" || row.invitation_expires_at === undefined) return false;
  return (
    row.invitation_expires_at === null ||
    savedMoment(row.invitation_expires_at).getTime() <= Date.now()
  );
}

export type CompanySummary = {
  id: string;
  slug: string;
  name: string;
  legalName: string;
  ein: string | null;
  status: string;
  total: number;
  active: number;
  invited: number;
  blocked: number;
  admins: number;
  activeAdmins: number;
};

export function summarizeCompanies(
  tenants: PlatformTenant[],
  credentials: PlatformCredential[],
): CompanySummary[] {
  const counts = { total: 0, active: 0, invited: 0, blocked: 0, admins: 0, activeAdmins: 0 };
  const bySlug = new Map<string, CompanySummary>(
    tenants.map((tenant) => [
      tenant.slug,
      {
        id: tenant.id,
        slug: tenant.slug,
        name: tenant.display_name,
        legalName: tenant.legal_name,
        ein: tenant.ein,
        status: tenant.status,
        ...counts,
      },
    ]),
  );
  for (const row of credentials) {
    if (!row.tenant_slug) continue;
    const company = bySlug.get(row.tenant_slug);
    if (!company) continue;
    company.total += 1;
    if (row.status === "ACTIVE") company.active += 1;
    if (row.status === "INVITED") company.invited += 1;
    if (row.status === "DISABLED") company.blocked += 1;
    if (ELEVATED_ROLES.has(row.role)) {
      company.admins += 1;
      if (row.status === "ACTIVE") company.activeAdmins += 1;
    }
  }
  return [...bySlug.values()].sort((a, b) => a.legalName.localeCompare(b.legalName));
}

export const lacksActiveAdmin = (company: CompanySummary) =>
  company.status === "ACTIVE" && company.activeAdmins === 0;

export type ApplicationState = "SUBMITTED" | "APPROVED" | "ACTIVE" | "REJECTED";

export function applicationState(application: CompanyApplication): ApplicationState {
  return application.tenant_status === "ACTIVE" ? "ACTIVE" : application.status;
}

/** Periods arrive as MM/DD/YYYY; year-first text sorts and compares as a date. */
function sortableDate(usa: string): string {
  const [month, day, year] = usa.split("/");
  return `${year}-${month}-${day}`;
}

export const periodKey = (sheet: ExcelTimesheet) => `${sheet.period_start}-${sheet.period_end}`;

export const comparePeriods = (a: ExcelTimesheet, b: ExcelTimesheet) =>
  sortableDate(b.period_start).localeCompare(sortableDate(a.period_start)) ||
  sortableDate(b.period_end).localeCompare(sortableDate(a.period_end));

/** Whether today's New York date falls inside the timesheet's period. */
export function isCurrentPeriod(sheet: ExcelTimesheet): boolean {
  const today = sortableDate(formatTimestampDateUsa(new Date()));
  return sortableDate(sheet.period_start) <= today && today <= sortableDate(sheet.period_end);
}

export function totalHours(sheet: ExcelTimesheet): string {
  const hours = sheet.scanned_rows
    .filter((row) => row.hours !== null)
    .map((row) => Number(row.hours));
  if (hours.length === 0) return "—";
  return String(Math.round(hours.reduce((sum, value) => sum + value, 0) * 100) / 100);
}

export const PERSON_TYPE_OPTIONS = WORKFORCE_TYPE_OPTIONS.filter((option) =>
  usesExcelTimesheet(option.value),
);

type SignIn = {
  role: string;
  role_code?: string;
  role_label?: string;
  permissions?: string[];
  workforce_type?: string;
};

/**
 * A sign-in's Type, or null when it has none. Admins and roles such as accountant are
 * stored as Client by default, so Client counts only for employee roles.
 */
export function personType(signIn: SignIn | null | undefined): string | null {
  if (!signIn) return null;
  const stored = (signIn.workforce_type || "CLIENT").toUpperCase();
  if (usesExcelTimesheet(stored)) return stored;
  const code = (signIn.role_code || signIn.role).toUpperCase();
  if (ELEVATED_ROLES.has(code)) return null;
  // An older server sends no permissions: keep showing what is stored.
  if (!signIn.permissions) return stored;
  const role = {
    code,
    display_name: signIn.role_label ?? "",
    is_elevated: false,
    permissions: signIn.permissions,
  };
  return showsWorkforceType(code, [role]) ? stored : null;
}

export const matchesType = (signIn: SignIn | null | undefined, type: string): boolean =>
  !type || personType(signIn) === type;

export function peopleCompanyOptions(people: InhouseStudent[]) {
  return [
    ...new Map(
      people
        .filter((person) => person.tenant_slug && person.tenant_name)
        .map((person) => [person.tenant_slug as string, person.tenant_name as string]),
    ),
  ]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
