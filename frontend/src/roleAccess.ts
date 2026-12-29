import type { StaffInviteResult, TenantRole } from "./api";

export type RoleOption = { value: string; label: string };

/**
 * Roles the signed-in person may give out. `currentCode` keeps the role someone already has in
 * the list, so their other details can still be saved.
 */
export function grantableRoleOptions(
  roles: TenantRole[] | undefined,
  currentCode?: string,
): RoleOption[] {
  return (roles ?? [])
    .filter(
      (role) => role.code === currentCode || (role.is_active && role.can_grant !== false),
    )
    .map((role) => ({
      value: role.code,
      label: role.is_elevated
        ? `${role.display_name} (elevated)`
        : `${role.display_name} (${role.permissions.length} permissions)`,
    }));
}

export function hidesRoles(roles: TenantRole[] | undefined): boolean {
  return (roles ?? []).some((role) => role.is_active && role.can_grant === false);
}

export const HIDDEN_ROLES_NOTE =
  "Roles with more access than yours aren't listed. Ask a Company Admin to assign those.";

export function invitationNotice(result: StaffInviteResult, renewed = false): string {
  const failed = result.email_sent === false;
  if (result.link_by_email_only) {
    const reason =
      "This person already uses this login elsewhere, so the link goes only to their email.";
    return failed
      ? `Invitation saved for ${result.email}, but the email was not delivered. ${reason} Use Resend to try again.`
      : `Invitation ${renewed ? "resent" : "sent"} to ${result.email}. ${reason}`;
  }
  if (failed) {
    return `Invitation ${renewed ? "renewed" : "created"} for ${result.email}, but email was not delivered. Share the enrollment link below (copy, email, or WhatsApp).`;
  }
  return `Invitation ${renewed ? "resent" : "sent"} to ${result.email}.`;
}
