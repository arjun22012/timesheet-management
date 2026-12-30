import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";

import { ALL_COMPANIES, type PeopleScope } from "./peopleScope";
import { LoadError, Loading } from "./platformUi";
import { Profile } from "./Profile";

export function PlatformPerson({ scope = ALL_COMPANIES }: { scope?: PeopleScope }) {
  const { membershipId = "" } = useParams();
  const person = useQuery({
    queryKey: [...scope.queryKey, membershipId],
    queryFn: () => scope.get(membershipId),
    staleTime: 0,
  });

  return (
    <section className="page-stack">
      <nav className="platform-person-links" aria-label="Person pages">
        <Link to={scope.peoplePath}>Back to Inhouse and students</Link>
        {person.data && scope.showsTimesheets && (
          <Link to={`${scope.timesheetsPath}?person=${membershipId}`}>View timesheets</Link>
        )}
      </nav>
      {person.isPending && <Loading>Loading details…</Loading>}
      {person.error && <LoadError error={person.error} onRetry={() => void person.refetch()} />}
      {person.data && <Profile key={membershipId} person={person.data} />}
    </section>
  );
}
