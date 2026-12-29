import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, NavLink, useLocation, useNavigate } from "react-router";

import { getUnreadNotificationCount } from "./api";
import { TenantPicker, useAuth } from "./auth";
import { navItemsForSession, type NavItem } from "./authSession";
import { useCompanyAlias } from "./useCompanyAlias";

const SIDEBAR_KEY = "gft-staff-sidebar-expanded";

const NAV_ICONS: Record<string, { tone: string; path: string }> = {
  "/platform": {
    tone: "rail-platform",
    path: "M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-9.5z",
  },
  "/platform/invite": {
    tone: "rail-users",
    path: "M15 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zm10-3v6m-3-3h6",
  },
  "/platform/timesheets": {
    tone: "rail-calendar",
    path: "M7 3v2M17 3v2M4 8h16M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm2 7h2v2H8v-2zm5 0h2v2h-2v-2zm-5 4h2v2H8v-2zm5 0h2v2h-2v-2z",
  },
  "/platform/credentials": {
    tone: "rail-settings",
    path: "M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zm2 0V8a4 4 0 0 1 8 0v3",
  },
  "/platform/applications": {
    tone: "rail-docs",
    path: "M4 5a2 2 0 0 1 2-2h7l5 5v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5zm9-1v5h5",
  },
  "/platform/inhouse-students": {
    tone: "rail-workforce",
    path: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1M17 8a2.5 2.5 0 1 0 0-5",
  },
  "/home": {
    tone: "rail-home",
    path: "M3 10.5 12 3l9 7.5V21a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1v-10.5z",
  },
  "/staff": {
    tone: "rail-users",
    path: "M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1m13.5-9a3 3 0 1 0-6 0 3 3 0 0 0 6 0zm5.5 9v-1a3.5 3.5 0 0 0-2.6-3.4M16.5 7.2a2.5 2.5 0 0 1 0 4.6",
  },
  "/employees": {
    tone: "rail-workforce",
    path: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1M17 8a2.5 2.5 0 1 0 0-5",
  },
  "/operations/clients": {
    tone: "rail-ops",
    path: "M3 21h18M5 21V8l7-4 7 4v13M9 21v-6h6v6",
  },
  "/operations/vendors": {
    tone: "rail-ops",
    path: "M4 7h16v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7zm4-4h8l2 4H6l2-4zm4 8v5m-3-2.5h6",
  },
  "/operations/implementations": {
    tone: "rail-ops",
    path: "M4 19h16M7 19V9l5-4 5 4v10M10 19v-4h4v4",
  },
  "/operations/mapping": {
    tone: "rail-ops",
    path: "M12 3v3m0 12v3M3 12h3m12 0h3M6.2 6.2l2.1 2.1m7.4 7.4 2.1 2.1m0-11.6-2.1 2.1M8.3 15.7l-2.1 2.1M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8z",
  },
  "/operations": {
    tone: "rail-ops",
    path: "M12 3v3m0 12v3M3 12h3m12 0h3M6.2 6.2l2.1 2.1m7.4 7.4 2.1 2.1m0-11.6-2.1 2.1M8.3 15.7l-2.1 2.1M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8z",
  },
  "/workforce": {
    tone: "rail-workforce",
    path: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7-1a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM4 19v-1a4 4 0 0 1 4-4h2a4 4 0 0 1 4 4v1m3-5h1.5A3.5 3.5 0 0 1 22 18.5V19",
  },
  "/documents": {
    tone: "rail-docs",
    path: "M4 5a2 2 0 0 1 2-2h7l5 5v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5zm9-1v5h5",
  },
  "/documents/upload": {
    tone: "rail-upload",
    path: "M12 16V7m0 0 4 4m-4-4-4 4M5 19h14",
  },
  "/documents/settings": {
    tone: "rail-settings",
    path: "M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9c.3.6.9 1 1.5 1.1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  },
  "/timesheets": {
    tone: "rail-calendar",
    path: "M7 3v2M17 3v2M4 8h16M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm2 7h2v2H8v-2zm5 0h2v2h-2v-2zm-5 4h2v2H8v-2zm5 0h2v2h-2v-2z",
  },
  "/profile": {
    tone: "rail-users",
    path: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1",
  },
  "/accounts": {
    tone: "rail-accounts",
    path: "M4 7h16v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7zm0 0V5a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v2M8 13h4m-4 3h8",
  },
  "/notifications": {
    tone: "rail-alerts",
    path: "M15 17h5l-1.4-1.4A2 2 0 0 1 18 14.2V11a6 6 0 1 0-12 0v3.2c0 .5-.2 1-.6 1.4L4 17h5m6 0v1a3 3 0 1 1-6 0v-1",
  },
  "/audit": {
    tone: "rail-audit",
    path: "M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2m-6 9 2 2 4-4",
  },
  "/": {
    tone: "rail-apply",
    path: "M12 5v14m0-14 5 5m-5-5-5 5",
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

function iconFor(path: string) {
  if (NAV_ICONS[path]) return NAV_ICONS[path];
  const match = Object.keys(NAV_ICONS)
    .filter((key) => key !== "/" && path.startsWith(`${key}/`))
    .sort((a, b) => b.length - a.length)[0];
  return NAV_ICONS[match] ?? NAV_ICONS["/home"];
}

function readExpandedPreference(): boolean {
  try {
    const saved = window.localStorage.getItem(SIDEBAR_KEY);
    if (saved === null) return true;
    return saved === "1";
  } catch {
    return true;
  }
}

function SidebarNavLink({
  item,
  homeTarget,
  resolvedActive,
  nativeTitle = true,
}: {
  item: NavItem;
  homeTarget: string;
  resolvedActive: (to: string) => boolean;
  nativeTitle?: boolean;
}) {
  const to = item.to === "/home" ? homeTarget : item.to;
  const meta = iconFor(item.to);
  const active = resolvedActive(item.to);
  return (
    <NavLink
      to={to}
      end={
        item.to === "/" ||
        item.to === "/home" ||
        item.to === "/platform" ||
        item.to === "/documents" ||
        item.to.startsWith("/operations/")
      }
      className={`sidebar-link ${meta.tone}${active ? " active" : ""}${
        item.group ? " sidebar-link-nested" : ""
      }`}
      title={nativeTitle ? item.label : undefined}
      aria-label={item.label}
    >
      <span className="sidebar-link-icon" aria-hidden="true">
        <Icon d={meta.path} />
      </span>
      <span className="sidebar-link-label">{item.label}</span>
    </NavLink>
  );
}

function CustomerHoverMenu({
  childrenItems,
  homeTarget,
  resolvedActive,
}: {
  childrenItems: NavItem[];
  homeTarget: string;
  resolvedActive: (to: string) => boolean;
}) {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const hoveringRef = useRef(false);
  const pathRef = useRef(location.pathname);
  const childActive = childrenItems.some((child) => resolvedActive(child.to));
  const menuOpen = open && !dismissed;

  const cancelClose = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const openMenu = () => {
    cancelClose();
    setDismissed(false);
    setOpen(true);
  };

  const closeAfterSelect = () => {
    cancelClose();
    setOpen(false);
    setDismissed(true);
    const active = document.activeElement;
    if (active instanceof HTMLElement && rootRef.current?.contains(active)) {
      active.blur();
    }
  };

  const scheduleClose = () => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      if (!hoveringRef.current) {
        setOpen(false);
        setDismissed(false);
      }
    }, 180);
  };

  useEffect(() => {
    const onDoc = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setDismissed(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      cancelClose();
    };
  }, []);

  useEffect(() => {
    if (pathRef.current === location.pathname) return;
    pathRef.current = location.pathname;
    closeAfterSelect();
  }, [location.pathname]);

  return (
    <div
      ref={rootRef}
      className={`sidebar-customer${menuOpen ? " is-open" : ""}${
        dismissed ? " is-dismissed" : ""
      }${childActive ? " is-active-child" : ""}`}
      onMouseEnter={() => {
        hoveringRef.current = true;
        if (!dismissed) openMenu();
      }}
      onMouseLeave={() => {
        hoveringRef.current = false;
        scheduleClose();
      }}
    >
      <button
        type="button"
        className={`sidebar-link rail-ops sidebar-customer-trigger${childActive ? " active" : ""}`}
        aria-haspopup="true"
        aria-expanded={menuOpen}
        aria-controls="sidebar-customer-menu"
        onClick={() => {
          // Hover already opened the menu; a follow-up click must keep it open.
          // Touch / click-without-hover toggles so a second tap can close.
          if (dismissed) {
            openMenu();
            return;
          }
          if (hoveringRef.current) {
            openMenu();
            return;
          }
          setOpen((value) => !value);
        }}
        onFocus={openMenu}
        title={menuOpen ? undefined : "Customer"}
      >
        <span className="sidebar-link-icon" aria-hidden="true">
          <Icon d="M3 21h18M5 21V8l7-4 7 4v13M9 21v-6h6v6" />
        </span>
        <span className="sidebar-link-label">Customer</span>
      </button>
      <div
        id="sidebar-customer-menu"
        className="sidebar-customer-menu"
        role="menu"
        onClick={closeAfterSelect}
      >
        {childrenItems.map((child) => (
          <div key={child.to} role="none">
            <SidebarNavLink
              item={child}
              homeTarget={homeTarget}
              resolvedActive={resolvedActive}
              nativeTitle={false}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Render flat nav items; consecutive Customer-group entries become one hover item. */
function renderSidebarLinks({
  navItems,
  homeTarget,
  resolvedActive,
}: {
  navItems: NavItem[];
  homeTarget: string;
  resolvedActive: (to: string) => boolean;
}) {
  const nodes: React.ReactNode[] = [];
  let index = 0;
  while (index < navItems.length) {
    const item = navItems[index];
    const group = item.group;
    if (!group) {
      nodes.push(
        <SidebarNavLink
          key={item.to}
          item={item}
          homeTarget={homeTarget}
          resolvedActive={resolvedActive}
        />,
      );
      index += 1;
      continue;
    }

    const children: NavItem[] = [];
    while (index < navItems.length && navItems[index].group === group) {
      children.push(navItems[index]);
      index += 1;
    }
    if (group === "Customer") {
      nodes.push(
        <CustomerHoverMenu
          key="group-Customer"
          childrenItems={children}
          homeTarget={homeTarget}
          resolvedActive={resolvedActive}
        />,
      );
    } else {
      children.forEach((child) => {
        nodes.push(
          <SidebarNavLink
            key={child.to}
            item={child}
            homeTarget={homeTarget}
            resolvedActive={resolvedActive}
          />,
        );
      });
    }
  }
  return nodes;
}

export function StaffChrome({ children }: { children: React.ReactNode }) {
  const { session, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const navItems = navItemsForSession(session);
  const email = session?.email ?? "";
  const [expanded, setExpanded] = useState(readExpandedPreference);

  const unread = useQuery({
    queryKey: ["unread-count", email],
    queryFn: () => getUnreadNotificationCount(email),
    enabled: Boolean(email && session?.tenantSlug),
    refetchInterval: 60_000,
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_KEY, expanded ? "1" : "0");
    } catch {
      /* ignore quota / private mode */
    }
  }, [expanded]);

  const companyAlias = useCompanyAlias();
  const tenantLabel = session?.tenantSlug ? companyAlias : "PLATFORM";
  const isPlatformAdmin =
    Boolean(session?.isPlatformAdmin) || session?.persona === "platform_admin";
  const homeTarget = isPlatformAdmin ? "/platform" : "/home";

  const onLogout = () => {
    logout();
    navigate("/login", { replace: true });
  };

  const resolvedActive = (to: string) => {
    if (to === "/") return location.pathname === "/";
    if (to === "/home") return location.pathname === "/home";
    if (to === "/documents") return location.pathname === "/documents";
    if (
      to === "/platform" ||
      to === "/documents/upload" ||
      to === "/documents/settings" ||
      to === "/operations/clients" ||
      to === "/operations/vendors" ||
      to === "/operations/implementations" ||
      to === "/operations/mapping"
    ) {
      return location.pathname === to;
    }
    return location.pathname === to || location.pathname.startsWith(`${to}/`);
  };

  return (
    <div
      className={`staff-chrome ${expanded ? "sidebar-expanded" : "sidebar-collapsed"}${
        isPlatformAdmin ? " platform-chrome" : ""
      }`}
    >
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
          {session ? (
            <Link to="/profile" className="staff-user" title="User profile" aria-label="User profile">
              <span className="staff-avatar" aria-hidden="true">
                {initials(session.displayName || session.email)}
              </span>
              <span className="staff-user-name">{session.displayName}</span>
            </Link>
          ) : null}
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
        <nav className="staff-sidebar" aria-label="Primary navigation">
          <button
            type="button"
            className="sidebar-toggle"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            aria-controls="staff-sidebar-links"
            title={expanded ? "Collapse sidebar" : "Expand sidebar"}
          >
            <Icon d={expanded ? "M15 6 9 12l6 6" : "M9 6l6 6-6 6"} />
            {expanded ? <span>Collapse</span> : null}
          </button>

          <div id="staff-sidebar-links" className="sidebar-links">
            {renderSidebarLinks({
              navItems,
              homeTarget,
              resolvedActive,
            })}
          </div>
        </nav>
        <div className="staff-main">{children}</div>
      </div>
    </div>
  );
}
