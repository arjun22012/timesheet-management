import { useState } from "react";
import { Link } from "react-router";

import {
  countLabel,
  peopleCompanyOptions,
  PERSON_TYPE_OPTIONS,
  useAddressFilters,
  usePlatformPeople,
} from "./platformData";
import {
  EmptyState,
  FilterBar,
  FilterSelect,
  LoadError,
  Loading,
  PageHeader,
  Panel,
  SearchField,
  StatusBadge,
} from "./platformUi";
import { NoPeople } from "./PlatformTimesheets";
import { workforceTypeLabel } from "./workforceTypes";

export function PlatformInhouseStudents() {
  const filters = useAddressFilters();
  const people = usePlatformPeople();
  const [search, setSearch] = useState("");
  const type = filters.get("type");
  const company = filters.get("company");
  const query = search.trim().toLowerCase();
  const all = people.data ?? [];
  const rows = all.filter(
    (person) =>
      (!type || person.workforce_type === type) &&
      (!company || person.tenant_slug === company) &&
      [person.display_name, person.email, person.tenant_name].some((text) =>
        text.toLowerCase().includes(query),
      ),
  );

  return (
    <section className="page-stack platform-page">
      <PageHeader
        icon="/platform/inhouse-students"
        title="Inhouse and students"
        description="Open a person to see their details and documents."
      >
        <Link className="platform-primary" to="/platform/invite">
          Invite user
        </Link>
      </PageHeader>
      <FilterBar
        count={people.isSuccess ? countLabel(rows.length, "person", "people") : undefined}
        onClear={
          type || company || search
            ? () => {
                setSearch("");
                filters.set({ type: "", company: "" });
              }
            : undefined
        }
      >
        <SearchField
          label="Search people"
          placeholder="Name, email or company"
          value={search}
          onChange={setSearch}
        />
        <FilterSelect
          label="Type"
          all="Inhouse and students"
          value={type}
          options={PERSON_TYPE_OPTIONS}
          onChange={(value) => filters.set({ type: value })}
        />
        <FilterSelect
          label="Company"
          all="All companies"
          value={company}
          options={peopleCompanyOptions(all)}
          onChange={(value) => filters.set({ company: value })}
        />
      </FilterBar>
      <Panel title="People">
        {people.isPending && <Loading>Loading people…</Loading>}
        {people.error && <LoadError error={people.error} onRetry={() => void people.refetch()} />}
        {people.isSuccess && rows.length === 0 && (
          <EmptyState>
            {all.length === 0 ? <NoPeople /> : <p>No person matches these filters.</p>}
          </EmptyState>
        )}
        {rows.length > 0 && (
          <table className="data-table platform-table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Type</th>
                <th scope="col">Company</th>
                <th scope="col">Work email</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((person) => (
                <tr key={person.membership_id}>
                  <td data-label="Name">
                    <Link to={`/platform/inhouse-students/${person.membership_id}`}>
                      {person.display_name}
                    </Link>
                  </td>
                  <td data-label="Type">{workforceTypeLabel(person.workforce_type)}</td>
                  <td data-label="Company">{person.tenant_name}</td>
                  <td data-label="Work email">{person.email}</td>
                  <td data-label="Status">
                    <StatusBadge status={person.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </section>
  );
}
