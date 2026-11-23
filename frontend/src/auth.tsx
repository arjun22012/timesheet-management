import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, NavLink, useLocation, useNavigate } from "react-router";

import { fetchAuthStatus, listMemberships, login } from "./api";
import {
  clearAuthSession,
  getAuthSession,
  PERSONA_HOME,
  personaFromMembership,
  subscribeAuth,
  setAuthSession,
  type AppPersona,
  type AuthSession,
} from "./authSession";

type AuthContextValue = {
  session: AuthSession | null;
  loginWithPassword: (email: string, password: string) => Promise<AuthSession>;
  logout: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => getAuthSession());

  useEffect(() => subscribeAuth(() => setSession(getAuthSession())), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      async loginWithPassword(email, password) {
        const result = await login({ email, password });
        const nextSession: AuthSession = {
          email: result.email,
          displayName: result.display_name,
          persona: personaFromMembership(result.is_platform_admin, result.membership_role),
          tenantSlug: result.tenant_slug,
          membershipRole: result.membership_role,
          isPlatformAdmin: result.is_platform_admin,
          accessToken: result.access_token,
        };
        setAuthSession(nextSession);
        return nextSession;
      },
      logout() {
        clearAuthSession();
      },
    }),
    [session],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used within AuthProvider");
  return value;
}

export function RequireAuth({
  personas,
  children,
}: {
  personas?: AppPersona[];
  children: ReactNode;
}) {
  const { session } = useAuth();
  const location = useLocation();
  if (!session) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  if (personas && !personas.includes(session.persona)) {
    return <Navigate to={PERSONA_HOME[session.persona]} replace />;
  }
  return children;
}

function LoginForm() {
  const navigate = useNavigate();
  const location = useLocation();
  const { session, loginWithPassword } = useAuth();
  const status = useQuery({ queryKey: ["auth-status"], queryFn: fetchAuthStatus });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const params = new URLSearchParams(location.search);
  const next = params.get("next");

  useEffect(() => {
    if (!session) return;
    navigate(next || PERSONA_HOME[session.persona], { replace: true });
  }, [session, next, navigate]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const active = await loginWithPassword(email, password);
      navigate(next || PERSONA_HOME[active.persona], { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="login-layout">
      <div className="page-heading">
        <p className="eyebrow">GFT Connect</p>
        <h1>Sign in</h1>
        <p>
          Use your enrolled work email. The platform super admin reviews company applications and
          activates workspaces; invited users enroll through secure invitation links.
        </p>
      </div>
      <form className="card form-grid login-form" onSubmit={onSubmit} noValidate>
        <label className="field">
          <span className="field-label">Work email</span>
          <input
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            type="text"
            inputMode="email"
            autoComplete="username"
            required
            aria-label="Work email"
          />
        </label>
        <label className="field">
          <span className="field-label">Password</span>
          <input
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            type="password"
            autoComplete="current-password"
            required
            minLength={8}
            aria-label="Password"
          />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={pending}>
          {pending ? "Signing in…" : "Sign in"}
        </button>
        <p className="login-switch">
          New company? <Link to="/">Submit an application</Link>
        </p>
      </form>
      {status.data && (
        <p className="muted">
          {status.data.app_name} · enrollment via invitation · super admin{" "}
          <code>{status.data.super_admin_email}</code>
        </p>
      )}
    </section>
  );
}

export function LoginHub() {
  const { session } = useAuth();
  if (session) {
    return <Navigate to={PERSONA_HOME[session.persona]} replace />;
  }
  return <LoginForm />;
}

export function PlatformLogin() {
  return <Navigate to="/login" replace />;
}
export function CompanyLogin() {
  return <Navigate to="/login" replace />;
}
export function EmployeeLogin() {
  return <Navigate to="/login" replace />;
}
export function ReviewerLogin() {
  return <Navigate to="/login" replace />;
}
export function AccountsLogin() {
  return <Navigate to="/login" replace />;
}

export function TenantPicker() {
  const { session } = useAuth();
  const memberships = useQuery({
    queryKey: ["auth-memberships", session?.email],
    queryFn: () => listMemberships(session!.email),
    enabled: Boolean(session?.email && !session.isPlatformAdmin),
  });

  if (!session || session.isPlatformAdmin) return null;

  const rows = memberships.data ?? [];
  if (rows.length <= 1) {
    return (
      <div className="tenant-chip" title="Active company">
        <span className="tenant-chip-label">Company</span>
        <strong>{session.tenantSlug ?? "—"}</strong>
      </div>
    );
  }

  return (
    <label className="tenant-picker">
      <span>Company</span>
      <select
        aria-label="Active company"
        value={session.tenantSlug ?? ""}
        onChange={(event) => {
          const next = rows.find((row) => row.tenant_slug === event.target.value);
          if (!next) return;
          setAuthSession({
            ...session,
            tenantSlug: next.tenant_slug,
            membershipRole: next.role,
            persona: personaFromMembership(session.isPlatformAdmin, next.role),
          });
          window.location.assign("/home");
        }}
      >
        {rows.map((row) => (
          <option key={row.tenant_id} value={row.tenant_slug}>
            {row.tenant_name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function SessionBadge() {
  const { session, logout } = useAuth();
  if (!session) {
    return (
      <div className="session-badge">
        <Link to="/login">Sign in</Link>
      </div>
    );
  }
  return (
    <div className="session-badge">
      <TenantPicker />
      <span>
        {session.displayName}
        <small>{session.persona.replaceAll("_", " ")}</small>
      </span>
      <button type="button" className="ghost" onClick={logout}>
        Sign out
      </button>
    </div>
  );
}

export function navItemsForSession(session: AuthSession | null): Array<{ to: string; label: string }> {
  if (!session) {
    return [
      { to: "/", label: "Apply" },
      { to: "/login", label: "Sign in" },
    ];
  }
  switch (session.persona) {
    case "platform_admin":
      return [
        { to: "/platform", label: "Platform" },
        { to: "/", label: "Apply" },
      ];
    case "company_admin":
      return [
        { to: "/home", label: "Home" },
        { to: "/operations", label: "Operations" },
        { to: "/workforce", label: "Workforce" },
        { to: "/documents", label: "Documents" },
        { to: "/timesheets", label: "Timesheets" },
        { to: "/accounts", label: "Accounts" },
        { to: "/notifications", label: "Alerts" },
        { to: "/audit", label: "Audit" },
      ];
    case "employee":
    case "timesheet_reviewer":
      return [
        { to: "/home", label: "Home" },
        { to: "/timesheets", label: "Timesheets" },
        { to: "/notifications", label: "Alerts" },
      ];
    case "accounts":
      return [
        { to: "/home", label: "Home" },
        { to: "/accounts", label: "Accounts" },
        { to: "/notifications", label: "Alerts" },
      ];
    default:
      return [{ to: "/login", label: "Sign in" }];
  }
}
