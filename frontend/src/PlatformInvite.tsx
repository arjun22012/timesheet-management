import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";

import {
  invitePlatformUser,
  listPlatformCompanyRoles,
  listPlatformTenants,
  type StaffInviteResult,
} from "./api";
import { PASSWORD_HINT, passwordPolicyErrors } from "./passwordPolicy";
import {
  showsWorkforceType,
  usesExcelTimesheet,
  WORKFORCE_TYPE_OPTIONS,
  workforceTypeLabel,
} from "./workforceTypes";

type InviteMethod = "password" | "invite";

function resultMessage(result: StaffInviteResult, typed: boolean): string {
  const type = typed ? ` Type: ${workforceTypeLabel(result.workforce_type)}.` : "";
  if (result.status === "ACTIVE") {
    return `Account created for ${result.email}.${type} They can sign in with the password you set.`;
  }
  if (result.email_sent === false) {
    return `Invitation created for ${result.email}.${type} The email was not delivered, so share the enrollment link below.`;
  }
  return `Invitation sent to ${result.email}.${type}`;
}

export function PlatformInvite() {
  const queryClient = useQueryClient();
  const [pickedTenantId, setPickedTenantId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [pickedRole, setPickedRole] = useState("");
  const [workforceType, setWorkforceType] = useState("CLIENT");
  const [method, setMethod] = useState<InviteMethod>("invite");
  const [password, setPassword] = useState("");
  const [passwordErrors, setPasswordErrors] = useState<string[]>([]);
  const [copied, setCopied] = useState<string | null>(null);

  const tenants = useQuery({ queryKey: ["platform-tenants"], queryFn: listPlatformTenants });
  const companies = (tenants.data ?? []).filter((tenant) => tenant.status === "ACTIVE");
  const tenantId = pickedTenantId || (companies.length === 1 ? companies[0].id : "");
  const roles = useQuery({
    queryKey: ["platform-company-roles", tenantId],
    queryFn: () => listPlatformCompanyRoles(tenantId),
    enabled: Boolean(tenantId),
  });

  const roleOptions = roles.data ?? [];
  const employeeRole = roleOptions.find((option) => showsWorkforceType(option.code, roleOptions));
  const role = roleOptions.some((option) => option.code === pickedRole)
    ? pickedRole
    : ((employeeRole ?? roleOptions[0])?.code ?? "");
  const typed = !role || showsWorkforceType(role, roleOptions);

  const invite = useMutation({
    mutationFn: () =>
      invitePlatformUser(tenantId, {
        email,
        display_name: displayName,
        role,
        password: method === "password" ? password : undefined,
        workforce_type: typed ? workforceType : "CLIENT",
      }),
    onSuccess: () => {
      setDisplayName("");
      setEmail("");
      setPassword("");
      void queryClient.invalidateQueries({ queryKey: ["platform-credentials"] });
      void queryClient.invalidateQueries({ queryKey: ["platform", "inhouse-students"] });
    },
  });
  const result = invite.data;
  const resultTyped = result ? showsWorkforceType(result.role_code, roleOptions) : false;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setCopied(null);
    const errors = method === "password" ? passwordPolicyErrors(password) : [];
    setPasswordErrors(errors);
    if (errors.length === 0) invite.mutate();
  }

  async function copyLink(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied("Enrollment link copied.");
    } catch {
      setCopied("Select the enrollment link and copy it manually.");
    }
  }

  return (
    <section className="page-stack">
      <header className="staff-welcome">
        <h1>Invite user</h1>
        <p>Add a person to a company and choose their type.</p>
      </header>
      <article className="card form-section">
        <div className="form-section-heading">
          <h2>User details</h2>
        </div>
        <form className="form-grid" onSubmit={onSubmit}>
          {tenants.error && (
            <p className="error form-span" role="alert">
              {(tenants.error as Error).message}
            </p>
          )}
          {tenants.isSuccess && companies.length === 0 && (
            <p className="form-span">
              No active company yet. <Link to="/platform/credentials">Register a company</Link> first.
            </p>
          )}
          <label className="field">
            <span>Company</span>
            <select
              value={tenantId}
              onChange={(event) => {
                setPickedTenantId(event.target.value);
                setPickedRole("");
              }}
              required
            >
              <option value="">Select company</option>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.display_name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Role</span>
            <select
              value={role}
              onChange={(event) => setPickedRole(event.target.value)}
              disabled={!tenantId}
              required
            >
              {!role && <option value="">{tenantId ? "Loading roles…" : "Select a company first"}</option>}
              {roleOptions.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.display_name}
                </option>
              ))}
            </select>
          </label>
          {roles.error && (
            <p className="error form-span" role="alert">
              {(roles.error as Error).message}
            </p>
          )}
          {roles.isSuccess && !employeeRole && (
            <p className="form-span">
              This company has no employee role yet. Its company admin adds one under Users, Role
              permissions. Type applies only to employee roles.
            </p>
          )}
          {typed && (
            <label className="field">
              <span>Type</span>
              <select
                value={workforceType}
                onChange={(event) => setWorkforceType(event.target.value)}
                required
              >
                {WORKFORCE_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            <span>Full name</span>
            <input
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              required
              minLength={2}
            />
          </label>
          <label className="field">
            <span>Corporate email</span>
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <fieldset className="field form-span">
            <legend>Sign-in method</legend>
            <label className="checkbox">
              <input
                type="radio"
                name="platform-invite-method"
                checked={method === "password"}
                onChange={() => setMethod("password")}
              />
              <span>Set a password</span>
            </label>
            <label className="checkbox">
              <input
                type="radio"
                name="platform-invite-method"
                checked={method === "invite"}
                onChange={() => {
                  setMethod("invite");
                  setPassword("");
                  setPasswordErrors([]);
                }}
              />
              <span>Send an invitation link</span>
            </label>
          </fieldset>
          {method === "password" && (
            <>
              <label className="field form-span">
                <span>Password</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  aria-describedby="platform-invite-password-hint"
                />
              </label>
              <small id="platform-invite-password-hint" className="field-hint form-span">
                {PASSWORD_HINT}
              </small>
              {passwordErrors.length > 0 && (
                <ul className="error form-span field-errors" role="alert">
                  {passwordErrors.map((message) => (
                    <li key={message}>{message}</li>
                  ))}
                </ul>
              )}
            </>
          )}
          {invite.error && (
            <p className="error form-span" role="alert">
              {(invite.error as Error).message}
            </p>
          )}
          {result && (
            <div className="form-span">
              <p className="success-note" role="status">
                {resultMessage(result, resultTyped)}
              </p>
              {resultTyped && usesExcelTimesheet(result.workforce_type) ? (
                <Link to={`/platform/inhouse-students/${result.membership_id}`}>Open details</Link>
              ) : (
                <Link to="/platform/credentials">See them in Credentials</Link>
              )}
            </div>
          )}
          {result?.invite_url && (
            <div className="field form-span">
              <label className="field">
                <span>Enrollment link</span>
                <input
                  value={result.invite_url}
                  readOnly
                  onFocus={(event) => event.target.select()}
                />
              </label>
              <div className="row-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => void copyLink(result.invite_url!)}
                >
                  Copy link
                </button>
                {copied && <span role="status">{copied}</span>}
              </div>
            </div>
          )}
          <div className="form-actions form-span">
            <button type="submit" disabled={invite.isPending || !tenantId || !role}>
              {invite.isPending
                ? "Saving…"
                : method === "password"
                  ? "Create account"
                  : "Send invitation"}
            </button>
          </div>
        </form>
      </article>
    </section>
  );
}
