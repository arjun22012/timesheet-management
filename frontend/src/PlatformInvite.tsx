import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";

import {
  invitePlatformStudent,
  listPlatformTenants,
  type StaffInviteResult,
} from "./api";
import { invitationNotice } from "./invitationNotice";
import { PASSWORD_HINT, passwordPolicyErrors } from "./passwordPolicy";
import { ALL_COMPANIES, type PeopleScope } from "./peopleScope";
import { PageHeader, ShareLink } from "./platformUi";
import {
  COMPANY_INVITE_TYPE_OPTIONS,
  showsWorkforceType,
  usesExcelTimesheet,
  workforceTypeLabel,
} from "./workforceTypes";

type InviteMethod = "password" | "invite";
type InviteKind = "company" | "student";

function resultMessage(result: StaffInviteResult, typed: boolean): string {
  const type = typed ? ` Type: ${workforceTypeLabel(result.workforce_type)}.` : "";
  if (result.status === "ACTIVE") {
    return `Account created for ${result.email}.${type} They can sign in with the password you set.`;
  }
  if (result.link_by_email_only) return `${invitationNotice(result)}${type}`;
  if (result.email_sent === false) {
    return `Invitation created for ${result.email}.${type} The email was not delivered, so share the enrollment link below.`;
  }
  return `Invitation sent to ${result.email}.${type}`;
}

/** Superadmin invite: company users need a company; students stay independent of any company. */
export function PlatformInvite({ scope = ALL_COMPANIES }: { scope?: PeopleScope }) {
  const { oneCompany } = scope;
  const queryClient = useQueryClient();
  const [inviteKind, setInviteKind] = useState<InviteKind>("company");
  const [pickedTenantId, setPickedTenantId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [pickedRole, setPickedRole] = useState("");
  const [workforceType, setWorkforceType] = useState<string>(oneCompany ? "INHOUSE" : "CLIENT");
  const [method, setMethod] = useState<InviteMethod>("invite");
  const [password, setPassword] = useState("");
  const [passwordErrors, setPasswordErrors] = useState<string[]>([]);
  const studentPath = !oneCompany && inviteKind === "student";

  const tenants = useQuery({
    queryKey: ["platform-tenants"],
    queryFn: listPlatformTenants,
    enabled: !oneCompany && !studentPath,
  });
  const companies = (tenants.data ?? []).filter((tenant) => tenant.status === "ACTIVE");
  const tenantId = pickedTenantId;
  const companyChosen = oneCompany || Boolean(tenantId);
  const roles = useQuery({
    queryKey: scope.rolesKey(tenantId),
    queryFn: () => scope.roles(tenantId),
    enabled: !studentPath && companyChosen,
  });

  const allRoles = roles.data ?? [];
  const roleOptions = oneCompany
    ? allRoles.filter((option) => option.is_active && showsWorkforceType(option.code, allRoles))
    : allRoles;
  const employeeRole = roleOptions.find((option) => showsWorkforceType(option.code, roleOptions));
  const role = roleOptions.some((option) => option.code === pickedRole)
    ? pickedRole
    : ((employeeRole ?? roleOptions[0])?.code ?? "");
  const typed = !studentPath && (!role || showsWorkforceType(role, roleOptions));

  const invite = useMutation({
    mutationFn: () =>
      studentPath
        ? invitePlatformStudent({
            email,
            display_name: displayName,
            password: method === "password" ? password : undefined,
          })
        : scope.invite(tenantId, {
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
      for (const queryKey of [scope.queryKey, ...scope.alsoLists]) {
        void queryClient.invalidateQueries({ queryKey });
      }
    },
  });
  const result = invite.data;
  const resultTyped = result ? studentPath || showsWorkforceType(result.role_code, roleOptions) : false;
  const canSubmit = studentPath
    ? !invite.isPending
    : !invite.isPending && companyChosen && Boolean(role);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const errors = method === "password" ? passwordPolicyErrors(password) : [];
    setPasswordErrors(errors);
    if (!studentPath && !companyChosen) return;
    if (errors.length === 0) invite.mutate();
  }

  return (
    <section className="page-stack platform-page">
      {oneCompany && (
        <nav className="platform-person-links" aria-label="Invite pages">
          <Link to={scope.peoplePath}>Back to Users</Link>
        </nav>
      )}
      <PageHeader
        icon="/platform/invite"
        title="Invite user"
        description={
          oneCompany
            ? "Add an Inhouse employee to your company."
            : "Invite a company user, or invite a student who is not attached to a company."
        }
      />
      <article className="card form-section">
        <div className="form-section-heading">
          <h2>User details</h2>
        </div>
        <form className="form-grid" onSubmit={onSubmit}>
          {!oneCompany && (
            <fieldset className="field form-span">
              <legend>Invite type</legend>
              <label className="checkbox">
                <input
                  type="radio"
                  name="platform-invite-kind"
                  checked={inviteKind === "company"}
                  onChange={() => {
                    setInviteKind("company");
                    setPickedRole("");
                  }}
                />
                <span>Company</span>
              </label>
              <label className="checkbox">
                <input
                  type="radio"
                  name="platform-invite-kind"
                  checked={inviteKind === "student"}
                  onChange={() => {
                    setInviteKind("student");
                    setPickedTenantId("");
                    setPickedRole("");
                  }}
                />
                <span>Student</span>
              </label>
            </fieldset>
          )}
          {!studentPath && tenants.error && (
            <p className="error form-span" role="alert">
              {(tenants.error as Error).message}
            </p>
          )}
          {!studentPath && tenants.isSuccess && companies.length === 0 && (
            <p className="form-span">
              No active company yet. <Link to="/platform/companies?new=1">Register a company</Link> first.
            </p>
          )}
          {!oneCompany && !studentPath && (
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
          )}
          {!studentPath && (
            <label className="field">
              <span>Role</span>
              <select
                value={role}
                onChange={(event) => setPickedRole(event.target.value)}
                disabled={!companyChosen}
                required
              >
                {!role && (
                  <option value="">
                    {!companyChosen
                      ? "Select a company first"
                      : roles.isSuccess
                        ? "No employee role"
                        : "Loading roles…"}
                  </option>
                )}
                {roleOptions.map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.display_name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!studentPath && roles.error && (
            <p className="error form-span" role="alert">
              {(roles.error as Error).message}
            </p>
          )}
          {!studentPath && roles.isSuccess && !employeeRole && (
            <p className="form-span">
              {oneCompany ? (
                <>
                  Your company has no employee role yet. Add one under <Link to="/staff">Users</Link>, Role
                  permissions, then come back.
                </>
              ) : (
                "This company has no employee role yet. Its company admin adds one under Users, Role permissions. Type applies only to employee roles."
              )}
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
                {COMPANY_INVITE_TYPE_OPTIONS.map((option) => (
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
            <span>{studentPath ? "Email" : "Corporate email"}</span>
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
                {resultMessage(result, resultTyped || studentPath)}
              </p>
              {resultTyped && usesExcelTimesheet(result.workforce_type) ? (
                <Link to={`${scope.peoplePath}/${result.membership_id}`}>Open details</Link>
              ) : (
                <Link to="/platform/credentials">See them in Credentials</Link>
              )}
            </div>
          )}
          {result?.invite_url && (
            <div className="form-span">
              <ShareLink key={result.invite_url} url={result.invite_url} />
            </div>
          )}
          <div className="form-actions form-span">
            <button type="submit" disabled={!canSubmit}>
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
