import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";

import { getPlatformInhouseStudent } from "./api";
import { LoadError, Loading } from "./platformUi";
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
          <Link to={`/platform/timesheets?person=${membershipId}`}>View timesheets</Link>
        )}
      </nav>
      {person.isPending && <Loading>Loading details…</Loading>}
      {person.error && <LoadError error={person.error} onRetry={() => void person.refetch()} />}
      {person.data && <Profile key={membershipId} person={person.data} />}
    </section>
  );
}
