import { Link, Navigate } from "react-router";
import type { PointerEvent as ReactPointerEvent } from "react";

import { useAuth } from "./auth";
import { PERSONA_HOME } from "./authSession";

const TILT_MAX_DEG = 5;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function clearCardTilt(el: HTMLElement) {
  el.style.removeProperty("--tilt-x");
  el.style.removeProperty("--tilt-y");
}

function setCardTilt(el: HTMLElement, event: ReactPointerEvent<HTMLAnchorElement>) {
  if (prefersReducedMotion()) {
    clearCardTilt(el);
    return;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return;
  const px = (event.clientX - rect.left) / rect.width - 0.5;
  const py = (event.clientY - rect.top) / rect.height - 0.5;
  el.style.setProperty("--tilt-x", `${(-py * TILT_MAX_DEG).toFixed(2)}deg`);
  el.style.setProperty("--tilt-y", `${(px * TILT_MAX_DEG).toFixed(2)}deg`);
}

export function PortalHome() {
  const { session } = useAuth();
  if (session) {
    return <Navigate to={PERSONA_HOME[session.persona]} replace />;
  }

  return (
    <section className="portal-home">
      <div className="portal-home-brand">
        <p className="portal-home-eyebrow">Workforce operations</p>
        <h1>GFT Connect</h1>
        <p className="portal-home-lead">
          Choose Application to register a new company, or Sign in if your company already uses GFT Connect.
        </p>
      </div>
      <div className="portal-home-cards">
        <Link
          className="portal-home-card"
          to="/apply"
          onPointerMove={(event) => setCardTilt(event.currentTarget, event)}
          onPointerLeave={(event) => clearCardTilt(event.currentTarget)}
          onPointerCancel={(event) => clearCardTilt(event.currentTarget)}
        >
          <span className="portal-home-card-index">01</span>
          <span className="portal-home-kicker">New company</span>
          <h2>Application</h2>
          <p>Submit a company application for operator review. A workspace is created after approval.</p>
          <span className="portal-home-action">Start application</span>
        </Link>
        <Link
          className="portal-home-card"
          to="/login"
          onPointerMove={(event) => setCardTilt(event.currentTarget, event)}
          onPointerLeave={(event) => clearCardTilt(event.currentTarget)}
          onPointerCancel={(event) => clearCardTilt(event.currentTarget)}
        >
          <span className="portal-home-card-index">02</span>
          <span className="portal-home-kicker">Existing company</span>
          <h2>Sign in</h2>
          <p>Open the sign-in page for an existing company workspace.</p>
          <span className="portal-home-action">Go to sign in</span>
        </Link>
      </div>
    </section>
  );
}
