import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import {
  downloadCompanyExcelTimesheet,
  downloadPlatformExcelTimesheet,
  getCompanyInhouseStudent,
  getPlatformInhouseStudent,
  invitePlatformUser,
  inviteStaff,
  listCompanyInhouseStudents,
  listPlatformCompanyRoles,
  listPlatformInhouseStudents,
  listTenantRoles,
  type InhouseStudent,
  type StaffInviteResult,
  type TenantRole,
} from "./api";
import { useAuth } from "./auth";
import { permissionsForSession } from "./authSession";

type InvitePayload = {
  email: string;
  display_name: string;
  role: string;
  password?: string;
  workforce_type?: string;
};

/** Where the Inhouse and students pages get their people, and which addresses they link to. */
export type PeopleScope = {
  /** The pages show one company's own people, so they leave out the company. */
  oneCompany: boolean;
  queryKey: Array<string | null>;
  list: () => Promise<InhouseStudent[]>;
  get: (membershipId: string) => Promise<InhouseStudent>;
  download: (membershipId: string, sheetId: string, fileName: string) => Promise<void>;
  rolesKey: (tenantId: string) => Array<string | null>;
  roles: (tenantId: string) => Promise<TenantRole[]>;
  invite: (tenantId: string, payload: InvitePayload) => Promise<StaffInviteResult>;
  /** Lists that also show a newly invited person. */
  alsoLists: string[][];
  peoplePath: string;
  invitePath: string;
  timesheetsPath: string;
  showsTimesheets: boolean;
};

export const ALL_COMPANIES: PeopleScope = {
  oneCompany: false,
  queryKey: ["platform", "inhouse-students"],
  list: listPlatformInhouseStudents,
  get: getPlatformInhouseStudent,
  download: (_membershipId, sheetId, fileName) => downloadPlatformExcelTimesheet(sheetId, fileName),
  rolesKey: (tenantId) => ["platform-company-roles", tenantId],
  roles: listPlatformCompanyRoles,
  invite: invitePlatformUser,
  alsoLists: [["platform-credentials"]],
  peoplePath: "/platform/inhouse-students",
  invitePath: "/platform/invite",
  timesheetsPath: "/platform/timesheets",
  showsTimesheets: true,
};

/** A deleted person is INACTIVE and no longer on the company Users list. */
export function companyWorkerVisible(
  worker: { status: string; work_email: string },
  staff: Array<{ email: string }> | undefined,
): boolean {
  if (worker.status !== "INACTIVE") return true;
  if (!staff) return false;
  const email = worker.work_email.trim().toLowerCase();
  return staff.some((member) => member.email.trim().toLowerCase() === email);
}

export const COMPANY_PEOPLE_KEY = "company-inhouse-students";

/** The signed-in company's own people, or null for a role that can't manage users. */
export function useCompanyPeople(): PeopleScope | null {
  const { session } = useAuth();
  return useMemo(() => {
    const granted = permissionsForSession(session);
    if (!session?.tenantSlug || session.isPlatformAdmin || !granted.has("users.manage")) {
      return null;
    }
    const { email, tenantSlug } = session;
    return {
      oneCompany: true,
      queryKey: [COMPANY_PEOPLE_KEY, email, tenantSlug],
      list: async () =>
        (await listCompanyInhouseStudents()).filter(
          (person) => person.workforce_type === "INHOUSE" && person.status !== "DISABLED",
        ),
      get: getCompanyInhouseStudent,
      download: downloadCompanyExcelTimesheet,
      rolesKey: () => ["tenant-roles", email, tenantSlug],
      roles: () => listTenantRoles(email),
      invite: (_tenantId, payload) => inviteStaff(email, payload),
      alsoLists: [["staff"], ["employee-360", "staff"], ["home-staff"]],
      peoplePath: "/staff",
      invitePath: "/staff",
      timesheetsPath: "/timesheets/inhouse-students",
      showsTimesheets: granted.has("timesheets.manage"),
    };
  }, [session]);
}

export const usePeople = (scope: PeopleScope) =>
  useQuery({ queryKey: scope.queryKey, queryFn: scope.list, staleTime: 0 });
