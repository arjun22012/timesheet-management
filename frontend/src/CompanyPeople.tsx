import type { ReactNode } from "react";
import { Navigate, NavLink } from "react-router";

import { useCompanyPeople, type PeopleScope } from "./peopleScope";
import { PlatformTimesheets } from "./PlatformTimesheets";

/** The page guard lets some roles without user management through, so each page checks again. */
function CompanyOnly({ children }: { children: (scope: PeopleScope) => ReactNode }) {
  const scope = useCompanyPeople();
  return scope ? children(scope) : <Navigate to="/home" replace />;
}

/** Separates Client timesheets from Excel ones, for roles that can open both. */
export function TimesheetTabs() {
  const scope = useCompanyPeople();
  if (!scope?.showsTimesheets) return null;
  return (
    <nav className="section-nav" aria-label="Timesheet sections">
      <NavLink to="/timesheets" end>
        Client timesheets
      </NavLink>
      <NavLink to={scope.timesheetsPath}>Inhouse employees</NavLink>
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
