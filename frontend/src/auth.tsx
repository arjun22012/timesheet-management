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

import { devLogin, listMemberships } from "./api";
import {
  clearAuthSession,
  DEMO_ACCOUNTS,
  findDemoAccount,
  getAuthSession,
  PERSONA_HOME,
  SHOW_DEMO_CREDENTIALS,
  subscribeAuth,
  setAuthSession,
  type AppPersona,
  type AuthSession,
  type DemoAccount,
} from "./authSession";

type AuthContextValue = {
  session: AuthSession | null;
  loginWithDemo: (account: DemoAccount) => Promise<AuthSession>;
  loginWithPassword: (email: string, password: string, persona?: AppPersona) => Promise<AuthSession>;
  logout: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => getAuthSession());

  useEffect(() => subscribeAuth(() => setSession(getAuthSession())), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      async loginWithDemo(account) {
        const result = await devLogin({
          email: account.email,
          password: account.password,
          persona: account.persona,
        });
        const nextSession: AuthSession = {
          email: result.email,
          displayName: result.display_name,
          persona: result.persona,
          tenantSlug: result.tenant_slug ?? account.tenantSlug,
          membershipRole: result.membership_role ?? account.membershipRole,
          isPlatformAdmin: result.is_platform_admin,
        };
        setAuthSession(nextSession);
        return nextSession;
      },
      async loginWithPassword(email, password, persona) {
        const local = findDemoAccount(email, password, persona);
        const result = await devLogin({ email, password, persona });
        const nextSession: AuthSession = {
          email: result.email,
          displayName: result.display_name,
          persona: result.persona,
          tenantSlug: result.tenant_slug ?? local?.tenantSlug ?? null,
          membershipRole: result.membership_role ?? local?.membershipRole ?? null,
          isPlatformAdmin: result.is_platform_admin,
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

function DemoCredentials({ account }: { account?: DemoAccount }) {
  if (!SHOW_DEMO_CREDENTIALS) return null;
  const rows = account ? [account] : DEMO_ACCOUNTS;
  return (
    <aside className="demo-credentials" aria-label="Local demo credentials">
      <p className="eyebrow">Local demo only</p>
      <p>Seeded credentials for development sign-in. Hidden outside local/dev builds.</p>
      <ul>
        {rows.map((row) => (
          <li key={row.email}>
            <strong>{row.label}</strong>
            <span>{row.email}</span>
            <code>{row.password}</code>
          </li>
        ))}
      </ul>
    </aside>
  );
}

function LoginForm({
  persona,
  title,
  subtitle,
}: {
  persona?: AppPersona;
  title: string;
  subtitle: string;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { session, loginWithPassword, loginWithDemo } = useAuth();
  const account = persona ? DEMO_ACCOUNTS.find((item) => item.persona === persona) : undefined;
  const [email, setEmail] = useState(account?.email ?? "");
  const [password, setPassword] = useState(account?.password ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const params = new URLSearchParams(location.search);
  const next = params.get("next");

  useEffect(() => {
    if (!session) return;
    if (persona && session.persona !== persona) return;
    navigate(next || PERSONA_HOME[session.persona], { replace: true });
  }, [session, persona, next, navigate]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const active = await loginWithPassword(email, password, persona);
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
        <p className="eyebrow">Secure sign-in</p>
        <h1>{title}</h1>
        <p>{subtitle}</p>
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
            aria-label="Password"
          />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={pending}>
          {pending ? "Signing in…" : "Sign in"}
        </button>
        {account && SHOW_DEMO_CREDENTIALS && (
          <button
            type="button"
            className="secondary"
            disabled={pending}
            onClick={async () => {
              setPending(true);
              setError(null);
              try {
                await loginWithDemo(account);
                navigate(next || account.homePath, { replace: true });
              } catch (err) {
                setError(err instanceof Error ? err.message : "Sign-in failed");
              } finally {
                setPending(false);
              }
            }}
          >
            Use demo {account.label.toLowerCase()}
          </button>
        )}
        <p className="login-switch">
          <Link to="/login">Choose a different role</Link>
          {" · "}
          <Link to="/">Company application</Link>
        </p>
      </form>
      <DemoCredentials account={account} />
    </section>
  );
}

export function LoginHub() {
  const { session } = useAuth();
  if (session) {
    return <Navigate to={PERSONA_HOME[session.persona]} replace />;
  }
  return (
    <section className="login-layout">
      <div className="page-heading">
        <p className="eyebrow">Workforce Ops access</p>
        <h1>Sign in by role</h1>
        <p>Choose your workspace. Development uses seeded demo accounts over the existing X-User-Email auth bridge.</p>
      </div>
      <div className="role-grid">
        {DEMO_ACCOUNTS.map((account) => (
          <NavLink key={account.persona} to={account.loginPath} className="role-card">
            <p className="eyebrow">{account.persona.replaceAll("_", " ")}</p>
            <h2>{account.label}</h2>
            <p>{account.description}</p>
          </NavLink>
        ))}
      </div>
      <DemoCredentials />
    </section>
  );
}

export function PlatformLogin() {
  return (
    <LoginForm
      persona="platform_admin"
      title="Platform admin sign-in"
      subtitle="Approve companies and activate isolated tenants."
    />
  );
}

export function CompanyLogin() {
  return (
    <LoginForm
      persona="company_admin"
      title="Company admin sign-in"
      subtitle="Manage operations, workforce, and document control for your tenant."
    />
  );
}

export function EmployeeLogin() {
  return (
    <LoginForm
      persona="employee"
      title="Employee portal sign-in"
      subtitle="Enter and submit your timesheets for the current assignment."
    />
  );
}

export function ReviewerLogin() {
  return (
    <LoginForm
      persona="timesheet_reviewer"
      title="Timesheet reviewer sign-in"
      subtitle="Client and employer reviewers approve exact timesheet versions."
    />
  );
}

export function AccountsLogin() {
  return (
    <LoginForm
      persona="accounts"
      title="Accounts sign-in"
      subtitle="Invoice, collect, and reconcile tenant billing activity."
    />
  );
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
      <div className="tenant-chip" title="Active tenant">
        <span className="tenant-chip-label">Tenant</span>
        <strong>{session.tenantSlug ?? "—"}</strong>
      </div>
    );
  }

  return (
    <label className="tenant-picker">
      <span>Tenant</span>
      <select
        aria-label="Active tenant"
        value={session.tenantSlug ?? ""}
        onChange={(event) => {
          const next = rows.find((row) => row.tenant_slug === event.target.value);
          if (!next) return;
          setAuthSession({
            ...session,
            tenantSlug: next.tenant_slug,
            membershipRole: next.role,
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
