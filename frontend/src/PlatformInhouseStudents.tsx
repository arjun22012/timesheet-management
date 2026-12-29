import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { listPlatformInhouseStudents } from "./api";
import { ExcelTemplateCard, NoPeople } from "./PlatformTimesheets";
import { workforceTypeLabel } from "./workforceTypes";

export function PlatformInhouseStudents() {
  const people = useQuery({
    queryKey: ["platform", "inhouse-students"],
    queryFn: listPlatformInhouseStudents,
    staleTime: 0,
  });

  return (
    <section className="page-stack">
      <header className="staff-welcome">
        <h1>Inhouse and students</h1>
        <p>Open a person to see their details, documents and timesheets.</p>
      </header>
      <article className="card form-section">
        <div className="form-section-heading">
          <h2>People</h2>
        </div>
        {people.isLoading && <p className="muted">Loading people…</p>}
        {people.error && (
          <p className="error" role="alert">
            {(people.error as Error).message}
          </p>
        )}
        {people.isSuccess && people.data.length === 0 && <NoPeople />}
        {people.isSuccess && people.data.length > 0 && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Type</th>
                  <th scope="col">Timesheets</th>
                  <th scope="col">Company</th>
                  <th scope="col">Work email</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {people.data.map((person) => (
                  <tr key={person.membership_id}>
                    <td>
                      <Link to={`/platform/inhouse-students/${person.membership_id}`}>
                        {person.display_name}
                      </Link>
                    </td>
                    <td>{workforceTypeLabel(person.workforce_type)}</td>
                    <td>
                      <Link
                        to={`/platform/timesheets?person=${person.membership_id}`}
                        aria-label={`Timesheets for ${person.display_name}`}
                      >
                        {person.timesheets.length} uploaded
                      </Link>
                    </td>
                    <td>{person.tenant_name}</td>
                    <td>{person.email}</td>
                    <td>{person.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>
      <ExcelTemplateCard />
    </section>
  );
}
