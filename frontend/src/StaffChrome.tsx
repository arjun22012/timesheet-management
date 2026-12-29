import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, NavLink, useLocation, useNavigate } from "react-router";

import { getUnreadNotificationCount } from "./api";
import { TenantPicker, useAuth } from "./auth";
import { navItemsForSession, type NavItem } from "./authSession";
import { NAV_ICONS } from "./navIcons";
import { useCompanyAlias } from "./useCompanyAlias";

const SIDEBAR_KEY = "gft-staff-sidebar-expanded";

export function Icon({ d }: { d: string }) {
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
  const userLabel = session && (
    <>
      <span className="staff-avatar" aria-hidden="true">
        {initials(session.displayName || session.email)}
      </span>
      <span className="staff-user-name">{session.displayName}</span>
    </>
  );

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
          {session && isPlatformAdmin ? (
            <span className="staff-user">{userLabel}</span>
          ) : session ? (
            <Link to="/profile" className="staff-user" title="User profile" aria-label="User profile">
              {userLabel}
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
