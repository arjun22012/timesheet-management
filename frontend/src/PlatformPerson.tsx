import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";

import { getPlatformInhouseStudent } from "./api";
import { PersonTimesheets } from "./PlatformTimesheets";
import { Profile } from "./Profile";

export function PlatformPerson() {
  const { membershipId = "" } = useParams();
  const person = useQuery({
    queryKey: ["platform", "inhouse-students", membershipId],
    queryFn: () => getPlatformInhouseStudent(membershipId),
    staleTime: 0,
  });

  return (
    <section className="page-stack">
      <nav className="platform-person-links" aria-label="Person pages">
        <Link to="/platform/inhouse-students">Back to Inhouse and students</Link>
        {person.data && (
          <Link to={`/platform/timesheets?person=${membershipId}`}>Open timesheets</Link>
        )}
      </nav>
      {person.isLoading && <p className="muted">Loading details…</p>}
      {person.error && (
        <p className="error" role="alert">
          {(person.error as Error).message}
        </p>
      )}
      {person.data && (
        <>
          <Profile key={membershipId} person={person.data} />
          <article className="card form-section">
            <div className="form-section-heading">
              <h2>Timesheets</h2>
            </div>
            <PersonTimesheets person={person.data} />
          </article>
        </>
      )}
    </section>
  );
}
