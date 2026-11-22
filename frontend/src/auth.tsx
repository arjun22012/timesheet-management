import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link, Navigate, NavLink, useLocation, useNavigate } from "react-router";

import { devLogin } from "./api";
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
  loginWithDemo: (account: DemoAccount) => Promise<void>;
  loginWithPassword: (email: string, password: string, persona?: AppPersona) => Promise<void>;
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
        setAuthSession({
          email: result.email,
          displayName: result.display_name,
          persona: result.persona,
          tenantSlug: result.tenant_slug ?? account.tenantSlug,
          membershipRole: result.membership_role ?? account.membershipRole,
          isPlatformAdmin: result.is_platform_admin,
        });
      },
      async loginWithPassword(email, password, persona) {
        const local = findDemoAccount(email, password, persona);
        const result = await devLogin({ email, password, persona });
        setAuthSession({
          email: result.email,
          displayName: result.display_name,
          persona: result.persona,
          tenantSlug: result.tenant_slug ?? local?.tenantSlug ?? null,
          membershipRole: result.membership_role ?? local?.membershipRole ?? null,
          isPlatformAdmin: result.is_platform_admin,
        });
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
      await loginWithPassword(email, password, persona);
      const active = getAuthSession();
      navigate(next || (active ? PERSONA_HOME[active.persona] : "/"), { replace: true });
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
      <form className="card form-grid login-form" onSubmit={onSubmit}>
        <label className="field">
          <span className="field-label">Work email</span>
          <input
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            type="email"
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
      <span>
        {session.displayName}
        <small>{session.persona.replaceAll("_", " ")}</small>
      </span>
      <button type="button" className="secondary" onClick={logout}>
        Sign out
      </button>
    </div>
  );
}

export function navItemsForSession(session: AuthSession | null): Array<{ to: string; label: string }> {
  if (!session) {
    return [
      { to: "/", label: "Company application" },
      { to: "/login", label: "Sign in" },
    ];
  }
  switch (session.persona) {
    case "platform_admin":
      return [
        { to: "/platform", label: "Platform review" },
        { to: "/", label: "Company application" },
      ];
    case "company_admin":
      return [
        { to: "/operations", label: "Operations" },
        { to: "/workforce", label: "Workforce" },
        { to: "/documents", label: "Documents" },
        { to: "/timesheets", label: "Timesheets" },
        { to: "/accounts", label: "Accounts" },
        { to: "/notifications", label: "Notifications" },
        { to: "/audit", label: "Audit" },
      ];
    case "employee":
    case "timesheet_reviewer":
      return [
        { to: "/timesheets", label: "Timesheets" },
        { to: "/notifications", label: "Notifications" },
      ];
    case "accounts":
      return [
        { to: "/accounts", label: "Accounts" },
        { to: "/notifications", label: "Notifications" },
      ];
    default:
      return [{ to: "/login", label: "Sign in" }];
  }
}
