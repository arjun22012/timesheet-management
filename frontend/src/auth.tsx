import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, NavLink, useLocation, useNavigate, useParams } from "react-router";

import {
  ApiError,
  ConnectionError,
  forgotPassword,
  listMemberships,
  login,
  resetPassword,
} from "./api";
import { companyAliasLabel, membershipAlias } from "./companyDisplay";
import { useCompanyAlias } from "./useCompanyAlias";
import {
  clearAuthSession,
  getAuthSession,
  isSessionResetPath,
  PERSONA_HOME,
  navItemsForSession,
  personaFromMembership,
  subscribeAuth,
  setAuthSession,
  type AppPersona,
  type AuthSession,
} from "./authSession";
import { PASSWORD_HINT, passwordPolicyErrors } from "./passwordPolicy";
import { PublicReturn } from "./PublicReturn";
import { useServerConnection, type ConnectionState } from "./serverConnection";

export { navItemsForSession };

type AuthContextValue = {
  session: AuthSession | null;
  loginWithPassword: (email: string, password: string) => Promise<AuthSession>;
  logout: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

const IDLE_TIMEOUT_MS = 3 * 60 * 1000;
const IDLE_EVENTS = ["pointerdown", "keydown", "mousemove", "scroll", "touchstart", "wheel"] as const;

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const credentialLink = isSessionResetPath(location.pathname);
  const [session, setSession] = useState<AuthSession | null>(() => {
    if (typeof window !== "undefined" && isSessionResetPath(window.location.pathname)) {
      clearAuthSession();
      return null;
    }
    return getAuthSession();
  });
  const activeSession = credentialLink ? null : session;

  useLayoutEffect(() => subscribeAuth(() => setSession(getAuthSession())), []);

  useLayoutEffect(() => {
    if (credentialLink && (session || getAuthSession())) {
      clearAuthSession();
      setSession(null);
    }
  }, [credentialLink, session]);

  useEffect(() => {
    if (!activeSession) return;
    let timer = 0;
    const expireIdleSession = () => {
      clearAuthSession();
      navigate("/login", { replace: true });
    };
    const bump = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(expireIdleSession, IDLE_TIMEOUT_MS);
    };
    bump();
    for (const eventName of IDLE_EVENTS) {
      window.addEventListener(eventName, bump, { passive: true });
    }
    return () => {
      window.clearTimeout(timer);
      for (const eventName of IDLE_EVENTS) {
        window.removeEventListener(eventName, bump);
      }
    };
  }, [navigate, activeSession]);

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
      session: activeSession,
      async loginWithPassword(email, password) {
        const result = await login({ email, password });
        const permissions = result.permissions ?? [];
        const isPlatformAdmin = Boolean(result.is_platform_admin);
        // Platform admins stay credentials-scoped even if the API still returns a
        // leftover company membership (MTWO-49 / MTWO-50 regression).
        const nextSession: AuthSession = {
          email: result.email,
          displayName: result.display_name,
          persona: personaFromMembership(
            isPlatformAdmin,
            isPlatformAdmin ? null : result.membership_role,
            isPlatformAdmin ? [] : permissions,
          ),
          tenantSlug: isPlatformAdmin ? null : result.tenant_slug,
          tenantName: isPlatformAdmin
            ? null
            : membershipAlias(result.memberships, result.tenant_slug),
          membershipRole: isPlatformAdmin ? null : result.membership_role,
          permissions: isPlatformAdmin ? [] : permissions,
          isPlatformAdmin,
          accessToken: result.access_token,
          workforceType: isPlatformAdmin ? null : result.workforce_type ?? "CLIENT",
        };
        setAuthSession(nextSession);
        return nextSession;
      },
      logout() {
        clearAuthSession();
      },
    }),
    [activeSession],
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
  if (personas && !personas.includes(session.persona)) {
    const platformRoute =
      personas.length === 1 && personas[0] === "platform_admin" && session.isPlatformAdmin;
    if (!platformRoute) {
      return <Navigate to={PERSONA_HOME[session.persona]} replace />;
    }
  }
  if (roles) {
    const membershipRole = (session.membershipRole ?? "").toUpperCase();
    const allowed = roles.map((role) => role.toUpperCase());
    const elevated = membershipRole === "COMPANY_ADMIN" || membershipRole === "OPERATIONS_MANAGER";
    // Elevated memberships retain full company route access; custom roles use permissions via nav.
    if (!allowed.includes(membershipRole) && !(elevated && allowed.includes("COMPANY_ADMIN"))) {
      const granted = new Set((session.permissions ?? []).map((item) => item.toLowerCase()));
      // Custom permission roles: allow company_admin persona routes when any listed role maps to
      // a permission the session holds (coarse gate; API still enforces bits).
      const staffCustomOk =
        session.persona === "company_admin" &&
        granted.size > 0 &&
        !allowed.every(
          (role) =>
            role === "WORKER" || role === "CLIENT_REVIEWER" || role === "TIMESHEET_APPROVER",
        );
      // MTWO-80: fill-only custom roles (e.g. EMP) map to employee persona but are not literal
      // WORKER — still allow /timesheets when fill/read is granted and WORKER is in the route gate.
      const workerCustomOk =
        allowed.includes("WORKER") &&
        (session.persona === "employee" || session.persona === "company_admin") &&
        (granted.has("timesheets.fill") || granted.has("timesheets.read"));
      const reviewerCustomOk =
        allowed.includes("TIMESHEET_APPROVER") &&
        session.persona === "timesheet_reviewer" &&
        granted.has("timesheets.approve");
      if (!staffCustomOk && !workerCustomOk && !reviewerCustomOk) {
        return <Navigate to={PERSONA_HOME[session.persona]} replace />;
      }
    }
  }
  return children;
}

function submitLabel(
  pending: boolean,
  state: ConnectionState | null,
  connectionFailed: boolean,
  busy: string,
  idle: string,
): string {
  if (!pending) return connectionFailed ? "Try again" : idle;
  if (state === "offline") return "Waiting for internet…";
  return state === "connecting" ? "Connecting…" : busy;
}

function LoginForm() {
  const navigate = useNavigate();
  const location = useLocation();
  const { session, loginWithPassword } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [connectionFailed, setConnectionFailed] = useState(false);
  const connection = useServerConnection();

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
    setConnectionFailed(false);
    try {
      const active = await connection.run(() => loginWithPassword(email, password), {
        retryOnce: true,
      });
      navigate(next || PERSONA_HOME[active.persona], { replace: true });
    } catch (err) {
      setConnectionFailed(err instanceof ConnectionError);
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="login-layout">
      <PublicReturn />
      <div className="page-heading">
        <h1>Sign in</h1>
      </div>
      <form className="gft-surface card form-grid login-form login-form-stack" onSubmit={onSubmit} noValidate>
        <label className="field">
          <span className="field-label">Work email</span>
          <input
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            type="text"
            inputMode="email"
            autoComplete="username"
            required
            readOnly={pending}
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
            readOnly={pending}
            minLength={8}
            aria-label="Password"
          />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        {connection.note && <p className="connection-note" role="status">{connection.note}</p>}
        <button type="submit" disabled={pending}>
          {submitLabel(pending, connection.state, connectionFailed, "Signing in…", "Sign in")}
        </button>
        <p className="login-switch">
          <Link to="/forgot-password">Forgot password?</Link>
        </p>
        <p className="login-switch">
          New company? <Link to="/apply">Submit an application</Link>
        </p>
      </form>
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
  const [connectionFailed, setConnectionFailed] = useState(false);
  const connection = useServerConnection();

  if (session) {
    return <Navigate to={PERSONA_HOME[session.persona]} replace />;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setConnectionFailed(false);
    setMessage(null);
    try {
      // Not repeated automatically: a lost reply would mean a second email that cancels the first link.
      const result = await connection.run(() => forgotPassword(email), { retryOnce: false });
      setMessage(result.message);
    } catch (err) {
      setConnectionFailed(err instanceof ConnectionError);
      setError(err instanceof Error ? err.message : "Could not start password reset");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="login-layout">
      <PublicReturn />
      <div className="page-heading">
        <h1>Forgot password</h1>
      </div>
      <form className="gft-surface card form-grid login-form" onSubmit={onSubmit} noValidate>
        <label className="field">
          <span className="field-label">Work email</span>
          <input
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            type="email"
            autoComplete="username"
            required
            readOnly={pending}
            aria-label="Work email"
          />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        {connection.note && <p className="connection-note" role="status">{connection.note}</p>}
        {message && <p className="success-note" role="status">{message}</p>}
        <button type="submit" disabled={pending || !email.includes("@")}>
          {submitLabel(pending, connection.state, connectionFailed, "Sending…", "Send reset link")}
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
  const [connectionFailed, setConnectionFailed] = useState(false);
  const connection = useServerConnection();

  useEffect(() => {
    if (session) {
      clearAuthSession();
    }
  }, [session]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!token) {
      setError("Reset link is missing");
      return;
    }
    const policyErrors = passwordPolicyErrors(password);
    if (policyErrors.length > 0) {
      setError(policyErrors.join(" "));
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match");
      return;
    }
    setPending(true);
    setError(null);
    setConnectionFailed(false);
    try {
      // Not repeated automatically: the link works once, so a repeat after a lost reply would fail.
      const result = await connection.run(() => resetPassword({ token, password }), {
        retryOnce: false,
      });
      const permissions = result.permissions ?? [];
      const nextSession: AuthSession = {
        email: result.email,
        displayName: result.display_name,
        persona: personaFromMembership(
          result.is_platform_admin,
          result.membership_role,
          permissions,
        ),
        tenantSlug: result.tenant_slug,
        tenantName: membershipAlias(result.memberships, result.tenant_slug),
        membershipRole: result.membership_role,
        permissions,
        isPlatformAdmin: result.is_platform_admin,
        accessToken: result.access_token,
        workforceType: result.workforce_type ?? "CLIENT",
      };
      setAuthSession(nextSession);
      navigate(PERSONA_HOME[nextSession.persona], { replace: true });
    } catch (err) {
      setConnectionFailed(err instanceof ConnectionError);
      if (connectionFailed && err instanceof ApiError && err.status === 404) {
        setError(
          "This link no longer works. Your new password may already be saved, so try signing in with it. " +
            "If that fails, ask for a new link.",
        );
        return;
      }
      setError(err instanceof Error ? err.message : "Could not reset password");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="login-layout">
      <PublicReturn />
      <div className="page-heading">
        <h1>Choose a new password</h1>
      </div>
      <form className="gft-surface card form-grid login-form" onSubmit={onSubmit} noValidate>
        <label className="field">
          <span className="field-label">New password</span>
          <input
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            type="password"
            autoComplete="new-password"
            required
            readOnly={pending}
            minLength={8}
            aria-label="New password"
            aria-describedby="reset-password-hint"
          />
        </label>
        <small id="reset-password-hint" className="field-hint">
          {PASSWORD_HINT}
        </small>
        <label className="field">
          <span className="field-label">Confirm password</span>
          <input
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            type="password"
            autoComplete="new-password"
            required
            readOnly={pending}
            minLength={8}
            aria-label="Confirm password"
          />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        {connection.note && <p className="connection-note" role="status">{connection.note}</p>}
        <button type="submit" disabled={pending}>
          {submitLabel(pending, connection.state, connectionFailed, "Saving…", "Save password")}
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
  const companyAlias = useCompanyAlias();

  if (!session) return null;

  if (session.isPlatformAdmin) {
    // Super admin stays platform-scoped. Tenant selection for credentials lives on
    // the Platform control page; no day-to-day company ops switcher here.
    return (
      <div className="tenant-chip" title="Platform console">
        <span className="tenant-chip-label">Scope</span>
        <strong>Platform</strong>
      </div>
    );
  }

  const rows = memberships.data ?? [];
  if (rows.length <= 1) {
    return (
      <div className="tenant-chip" title="Active company">
        <span className="tenant-chip-label">Company</span>
        <strong>{companyAlias}</strong>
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
          const permissions = next.permissions ?? [];
          setAuthSession({
            ...session,
            tenantSlug: next.tenant_slug,
            tenantName: next.tenant_name,
            membershipRole: next.role,
            permissions,
            workforceType: next.workforce_type ?? "CLIENT",
            persona: personaFromMembership(session.isPlatformAdmin, next.role, permissions),
          });
          window.location.assign("/home");
        }}
      >
        {rows.map((row) => (
          <option key={row.tenant_id} value={row.tenant_slug}>
            {companyAliasLabel(row.tenant_name)}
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

