import { Link, Navigate } from "react-router";

import { useAuth } from "./auth";
import { PERSONA_HOME } from "./authSession";

export function PortalHome() {
  const { session } = useAuth();
  if (session) {
    return <Navigate to={PERSONA_HOME[session.persona]} replace />;
  }

  return (
    <section className="portal-home">
      <div className="page-heading portal-home-heading">
        <h1>GFT Connect</h1>
        <p>Choose Application to register a new company, or Sign in if your company already uses GFT Connect.</p>
      </div>
      <div className="portal-home-cards">
        <Link className="gft-surface gft-surface--interactive portal-home-card" to="/apply">
          <span className="portal-home-kicker">New company</span>
          <h2>Application</h2>
          <p>Submit a company application for operator review. A workspace is created after approval.</p>
          <span className="portal-home-action">Start application</span>
        </Link>
        <Link className="gft-surface gft-surface--interactive portal-home-card" to="/login">
          <span className="portal-home-kicker">Existing company</span>
          <h2>Sign in</h2>
          <p>Open the sign-in page for an existing company workspace.</p>
          <span className="portal-home-action">Go to sign in</span>
        </Link>
      </div>
    </section>
  );
}
