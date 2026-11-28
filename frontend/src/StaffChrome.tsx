import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, NavLink, useLocation, useNavigate } from "react-router";

import { getUnreadNotificationCount } from "./api";
import { TenantPicker, useAuth } from "./auth";
import { navItemsForSession } from "./authSession";

const RAIL_ICONS: Record<string, { label: string; tone: string; path: string }> = {
  "/home": { label: "Home", tone: "rail-home", path: "M3 10.5 12 3l9 7.5V21a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1v-10.5z" },
  "/timesheets": {
    label: "Timesheets",
    tone: "rail-calendar",
    path: "M7 3v2M17 3v2M4 8h16M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm2 7h2v2H8v-2zm5 0h2v2h-2v-2zm-5 4h2v2H8v-2zm5 0h2v2h-2v-2z",
  },
  "/documents": {
    label: "Documents",
    tone: "rail-docs",
    path: "M4 5a2 2 0 0 1 2-2h7l5 5v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5zm9-1v5h5",
  },
  "/refer": {
    label: "Refer a Friend",
    tone: "rail-gift",
    path: "M12 8v13m0-13H8.5A2.5 2.5 0 1 1 11 5.5L12 8zm0 0h3.5A2.5 2.5 0 1 0 13 5.5L12 8zM5 11h14v10H5V11z",
  },
};

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="rail-svg">
      <path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" d={d} />
    </svg>
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function StaffChrome({ children }: { children: React.ReactNode }) {
  const { session, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const navItems = navItemsForSession(session);
  const email = session?.email ?? "";
  const moreRef = useRef<HTMLDetailsElement>(null);

  const unread = useQuery({
    queryKey: ["unread-count", email, session?.tenantSlug],
    queryFn: () => getUnreadNotificationCount(email),
    enabled: Boolean(email && session?.tenantSlug),
    refetchInterval: 60_000,
  });

  useEffect(() => {
    moreRef.current?.removeAttribute("open");
  }, [location.pathname, location.hash]);

  const railKeys = ["/home", "/timesheets", "/documents", "/refer"] as const;
  const canDocuments = navItems.some((item) => item.to.startsWith("/documents"));
  const canTimesheets = navItems.some((item) => item.to.startsWith("/timesheets"));
  const moreItems = navItems.filter(
    (item) =>
      !["/home", "/timesheets", "/documents", "/notifications"].includes(item.to) &&
      !item.to.startsWith("/documents"),
  );

  const tenantLabel = session?.tenantSlug?.toUpperCase() || "PLATFORM";
  const homeTarget =
    session?.persona === "platform_admin" && !session.tenantSlug ? "/platform" : "/home";

  const onLogout = () => {
    logout();
    navigate("/login", { replace: true });
  };

  return (
    <div className="staff-chrome">
      <header className="staff-topbar">
        <div className="staff-topbar-left">
          <Link to={homeTarget} className="staff-brand">
            <span className="staff-brand-mark" aria-hidden="true" />
            GFT <span>Connect</span>
          </Link>
        </div>
        <div className="staff-topbar-center">
          <span className="staff-tenant-badge">{tenantLabel}</span>
        </div>
        <div className="staff-topbar-right">
          {session ? <TenantPicker /> : null}
          {session?.tenantSlug ? (
            <Link to="/notifications" className="staff-bell" aria-label="Notifications">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M15 17h5l-1.4-1.4A2 2 0 0 1 18 14.2V11a6 6 0 1 0-12 0v3.2c0 .5-.2 1-.6 1.4L4 17h5m6 0v1a3 3 0 1 1-6 0v-1"
                />
              </svg>
              <span className="staff-bell-count">{unread.data?.unread ?? 0}</span>
            </Link>
          ) : null}
          {session && (
            <div className="staff-user">
              <span className="staff-avatar" aria-hidden="true">
                {initials(session.displayName || session.email)}
              </span>
              <span className="staff-user-name">{session.displayName}</span>
            </div>
          )}
          <button type="button" className="staff-logout" onClick={onLogout} aria-label="Sign out" title="Sign out">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4m7 14 5-5-5-5m5 5H9"
              />
            </svg>
          </button>
        </div>
      </header>

      <div className="staff-body">
        <nav className="icon-rail" aria-label="Quick navigation">
          {railKeys.map((key) => {
            if (key === "/documents" && !canDocuments) return null;
            if (key === "/timesheets" && !canTimesheets) return null;
            const meta = RAIL_ICONS[key];
            const to =
              key === "/refer"
                ? session?.tenantSlug
                  ? "/home#refer-a-friend"
                  : "/platform"
                : key === "/home"
                  ? homeTarget
                  : key;
            const active =
              key === "/refer"
                ? location.pathname === "/home" && location.hash === "#refer-a-friend"
                : key === "/home"
                  ? location.pathname === "/home" && location.hash !== "#refer-a-friend"
                  : location.pathname === key || location.pathname.startsWith(`${key}/`);
            return (
              <NavLink
                key={key}
                to={to}
                className={`rail-item ${meta.tone}${active ? " active" : ""}`}
                title={meta.label}
                aria-label={meta.label}
                onClick={(event) => {
                  if (key === "/refer" && location.pathname === "/home") {
                    event.preventDefault();
                    if (location.hash !== "#refer-a-friend") {
                      navigate("/home#refer-a-friend");
                    } else {
                      document
                        .getElementById("refer-a-friend")
                        ?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }
                  }
                }}
              >
                <Icon d={meta.path} />
              </NavLink>
            );
          })}
          {moreItems.length > 0 && (
            <details ref={moreRef} className="rail-more">
              <summary className="rail-item rail-more-trigger" title="More">
                <Icon d="M12 6.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm0 7a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm0 7a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z" />
              </summary>
              <div className="rail-more-menu">
                {moreItems.map((item) => (
                  <NavLink key={item.to} to={item.to} onClick={() => moreRef.current?.removeAttribute("open")}>
                    {item.label}
                  </NavLink>
                ))}
              </div>
            </details>
          )}
        </nav>
        <div className="staff-main">{children}</div>
      </div>
    </div>
  );
}
