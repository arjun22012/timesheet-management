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
import { Link, Navigate, NavLink, useLocation, useNavigate, useParams } from "react-router";

import {
  fetchAuthStatus,
  forgotPassword,
  listMemberships,
  listPlatformTenants,
  login,
  resetPassword,
} from "./api";
import {
  clearAuthSession,
  getAuthSession,
  PERSONA_HOME,
  navItemsForSession,
  personaFromMembership,
  subscribeAuth,
  setAuthSession,
  type AppPersona,
  type AuthSession,
} from "./authSession";

export { navItemsForSession };

type AuthContextValue = {
  session: AuthSession | null;
  loginWithPassword: (email: string, password: string) => Promise<AuthSession>;
  logout: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => getAuthSession());

  useEffect(() => subscribeAuth(() => setSession(getAuthSession())), []);

  // Drop expired tokens without waiting for the next API 401.
  useEffect(() => {
    const sync = () => setSession(getAuthSession());
    const id = window.setInterval(sync, 60_000);
    window.addEventListener("focus", sync);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", sync);
    };
  }, []);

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
  roles,
  children,
}: {
  personas?: AppPersona[];
  roles?: string[];
  children: ReactNode;
}) {
  const { session } = useAuth();
  const location = useLocation();
  if (!session) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  // Platform / super admins inherit company-admin access when a tenant is selected.
  const elevatedAdmin =
    session.isPlatformAdmin &&
    Boolean(session.tenantSlug) &&
    (session.membershipRole ?? "").toUpperCase() === "COMPANY_ADMIN";
  if (personas && !personas.includes(session.persona)) {
    // Super admin may keep company_admin persona while still opening /platform.
    const platformRoute =
      personas.length === 1 && personas[0] === "platform_admin" && session.isPlatformAdmin;
    const companyOk = elevatedAdmin && personas.includes("company_admin");
    if (!platformRoute && !companyOk) {
      return <Navigate to={PERSONA_HOME[session.persona]} replace />;
    }
  }
  if (roles) {
    const membershipRole = (session.membershipRole ?? "").toUpperCase();
    const allowed = roles.map((role) => role.toUpperCase());
    if (
      !allowed.includes(membershipRole) &&
      !(session.isPlatformAdmin && allowed.includes("COMPANY_ADMIN"))
    ) {
      return <Navigate to={PERSONA_HOME[session.persona]} replace />;
    }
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
          Sign in with your enrolled corporate email and password. New users receive a secure
          enrollment link from their company administrator.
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
          <Link to="/forgot-password">Forgot password?</Link>
        </p>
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

export function ForgotPasswordPage() {
  const { session } = useAuth();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (session) {
    return <Navigate to={PERSONA_HOME[session.persona]} replace />;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const result = await forgotPassword(email);
      setMessage(result.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start password reset");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="login-layout">
      <div className="page-heading">
        <p className="eyebrow">GFT Connect</p>
        <h1>Forgot password</h1>
        <p>Enter your work email and we will send a one-time reset link if an account exists.</p>
      </div>
      <form className="card form-grid login-form" onSubmit={onSubmit} noValidate>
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
        {error && <p className="error" role="alert">{error}</p>}
        {message && <p className="success-note" role="status">{message}</p>}
        <button type="submit" disabled={pending || !email.includes("@")}>
          {pending ? "Sending…" : "Send reset link"}
        </button>
        <p className="login-switch">
          <Link to="/login">Back to sign in</Link>
        </p>
      </form>
    </section>
  );
}

export function ResetPasswordPage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { session } = useAuth();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (session) {
    return <Navigate to={PERSONA_HOME[session.persona]} replace />;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!token) {
      setError("Reset link is missing");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await resetPassword({ token, password });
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
      navigate(PERSONA_HOME[nextSession.persona], { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reset password");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="login-layout">
      <div className="page-heading">
        <p className="eyebrow">GFT Connect</p>
        <h1>Choose a new password</h1>
        <p>This link works once. After saving, you will be signed in automatically.</p>
      </div>
      <form className="card form-grid login-form" onSubmit={onSubmit} noValidate>
        <label className="field">
          <span className="field-label">New password</span>
          <input
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            aria-label="New password"
          />
        </label>
        <label className="field">
          <span className="field-label">Confirm password</span>
          <input
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            aria-label="Confirm password"
          />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={pending || password.length < 8}>
          {pending ? "Saving…" : "Save password"}
        </button>
        <p className="login-switch">
          <Link to="/login">Back to sign in</Link>
        </p>
      </form>
    </section>
  );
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
  const platformTenants = useQuery({
    queryKey: ["platform-tenants", session?.email],
    queryFn: listPlatformTenants,
    enabled: Boolean(session?.email && session.isPlatformAdmin),
  });

  if (!session) return null;

  if (session.isPlatformAdmin) {
    const rows = (platformTenants.data ?? []).filter((row) => row.status === "ACTIVE");
    return (
      <label className="tenant-picker">
        <span>Company</span>
        <select
          aria-label="Active company"
          value={session.tenantSlug ?? ""}
          onChange={(event) => {
            const slug = event.target.value;
            if (!slug) {
              setAuthSession({
                ...session,
                tenantSlug: null,
                membershipRole: null,
                persona: "platform_admin",
              });
              window.location.assign("/platform");
              return;
            }
            const next = rows.find((row) => row.slug === slug);
            if (!next) return;
            setAuthSession({
              ...session,
              tenantSlug: next.slug,
              // Hierarchy: super admin acts with company-admin authority in the tenant.
              membershipRole: "COMPANY_ADMIN",
              persona: "company_admin",
            });
            window.location.assign("/timesheets");
          }}
        >
          <option value="">Platform console</option>
          {rows.map((row) => (
            <option key={row.id} value={row.slug}>
              {row.display_name}
            </option>
          ))}
        </select>
      </label>
    );
  }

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

