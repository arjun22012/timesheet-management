import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { getConsultantProfile } from "./api";
import { useAuth } from "./auth";
import { useCompanyAlias } from "./useCompanyAlias";

function displayOrDash(value: string | null | undefined): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : "—";
}

export function Profile() {
  const { session } = useAuth();
  const email = session?.email ?? "";
  const ready = Boolean(email && session?.tenantSlug);

  const profile = useQuery({
    queryKey: ["consultant-profile", email, session?.tenantSlug],
    queryFn: getConsultantProfile,
    enabled: ready,
  });

  const data = profile.data;
  const firstName = data?.legal_first_name || session?.displayName?.split(/\s+/)[0] || "";
  const lastName =
    data?.legal_last_name ||
    session?.displayName?.split(/\s+/).slice(1).join(" ") ||
    "";
  const preferred = data?.preferred_name || session?.displayName || "—";
  const workEmail = data?.work_email || email || "—";
  const companyAlias = useCompanyAlias();

  return (
    <section className="consultant-profile">
      <div className="staff-home-toolbar">
        <nav className="staff-breadcrumb" aria-label="Breadcrumb">
          <Link to="/home">Home</Link>
          <span aria-hidden="true">/</span>
          <span>Profile</span>
        </nav>
      </div>

      <header className="staff-welcome consultant-page-head">
        <h1>User profile</h1>
        <p>Personal, contact, and mailing details linked to your consultant record.</p>
      </header>

      {!session?.tenantSlug && (
        <p className="muted">Select a company from the top bar to view your profile.</p>
      )}

      {profile.isLoading && <p className="muted">Loading profile…</p>}
      {profile.error && (
        <p className="error" role="alert">
          {(profile.error as Error).message}
        </p>
      )}

      {ready && !profile.isLoading && (
        <>
          {!data?.linked && (
            <p className="staff-inline-note" role="status">
              No workforce consultant record is linked to {email}. Showing sign-in details only;
              ask your company admin to match your work email on the consultant profile.
            </p>
          )}

          <div className="consultant-profile-grid">
            <section className="gft-surface home-panel consultant-panel">
              <header className="home-panel-head">
                <h2>Personal</h2>
              </header>
              <dl className="consultant-profile-fields">
                <div>
                  <dt>Preferred name</dt>
                  <dd>{displayOrDash(preferred)}</dd>
                </div>
                <div>
                  <dt>Legal first name</dt>
                  <dd>{displayOrDash(firstName)}</dd>
                </div>
                <div>
                  <dt>Legal last name</dt>
                  <dd>{displayOrDash(lastName)}</dd>
                </div>
                <div>
                  <dt>Employee number</dt>
                  <dd>{displayOrDash(data?.employee_number)}</dd>
                </div>
                <div>
                  <dt>Status</dt>
                  <dd>{displayOrDash(data?.status)}</dd>
                </div>
                <div>
                  <dt>Company</dt>
                  <dd>{companyAlias}</dd>
                </div>
              </dl>
            </section>

            <section className="gft-surface home-panel consultant-panel">
              <header className="home-panel-head">
                <h2>Contact</h2>
              </header>
              <dl className="consultant-profile-fields">
                <div>
                  <dt>Work email</dt>
                  <dd>{displayOrDash(workEmail)}</dd>
                </div>
                <div>
                  <dt>Phone</dt>
                  <dd>{displayOrDash(data?.phone)}</dd>
                </div>
              </dl>
            </section>

            <section className="gft-surface home-panel consultant-panel">
              <header className="home-panel-head">
                <h2>Mailing address</h2>
              </header>
              {data?.linked && (data.address_line1 || data.city) ? (
                <dl className="consultant-profile-fields">
                  <div>
                    <dt>Address line 1</dt>
                    <dd>{displayOrDash(data.address_line1)}</dd>
                  </div>
                  <div>
                    <dt>Address line 2</dt>
                    <dd>{displayOrDash(data.address_line2)}</dd>
                  </div>
                  <div>
                    <dt>City</dt>
                    <dd>{displayOrDash(data.city)}</dd>
                  </div>
                  <div>
                    <dt>State / region</dt>
                    <dd>{displayOrDash(data.region)}</dd>
                  </div>
                  <div>
                    <dt>ZIP / postal</dt>
                    <dd>{displayOrDash(data.postal_code)}</dd>
                  </div>
                  <div>
                    <dt>Country</dt>
                    <dd>{displayOrDash(data.country)}</dd>
                  </div>
                </dl>
              ) : (
                <p className="announce-empty home-panel-pad">No mailing address on file.</p>
              )}
            </section>
          </div>
        </>
      )}
    </section>
  );
}
