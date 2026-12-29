import type { ReactNode } from "react";
import { Navigate, NavLink } from "react-router";

import { useCompanyPeople, type PeopleScope } from "./peopleScope";
import { PlatformInhouseStudents } from "./PlatformInhouseStudents";
import { PlatformInvite } from "./PlatformInvite";
import { PlatformPerson } from "./PlatformPerson";
import { PlatformTimesheets } from "./PlatformTimesheets";

/** The page guard lets some roles without user management through, so each page checks again. */
function CompanyOnly({ children }: { children: (scope: PeopleScope) => ReactNode }) {
  const scope = useCompanyPeople();
  return scope ? children(scope) : <Navigate to="/home" replace />;
}

export const CompanyInhouseStudents = () => (
  <CompanyOnly>{(scope) => <PlatformInhouseStudents scope={scope} />}</CompanyOnly>
);

export const CompanyInvite = () => (
  <CompanyOnly>{(scope) => <PlatformInvite scope={scope} />}</CompanyOnly>
);

export const CompanyPerson = () => (
  <CompanyOnly>{(scope) => <PlatformPerson scope={scope} />}</CompanyOnly>
);

/** Separates Client timesheets from Excel ones, for roles that can open both. */
export function TimesheetTabs() {
  const scope = useCompanyPeople();
  if (!scope?.showsTimesheets) return null;
  return (
    <nav className="section-nav" aria-label="Timesheet sections">
      <NavLink to="/timesheets" end>
        Client timesheets
      </NavLink>
      <NavLink to={scope.timesheetsPath}>Inhouse and students</NavLink>
    </nav>
  );
}

export const CompanyExcelTimesheets = () => (
  <CompanyOnly>
    {(scope) =>
      scope.showsTimesheets ? (
        <div className="page-stack">
          <TimesheetTabs />
          <PlatformTimesheets scope={scope} />
        </div>
      ) : (
        <Navigate to="/timesheets" replace />
      )
    }
  </CompanyOnly>
);
