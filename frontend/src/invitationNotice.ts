import type { StaffInviteResult } from "./api";

export function invitationNotice(result: StaffInviteResult, renewed = false): string {
  const failed = result.email_sent === false;
  if (result.link_by_email_only) {
    return failed
      ? `The invitation for ${result.email} was saved, but the email could not be sent. They already have a GFT Connect login, so the link can't be shown here. Use Resend to try again.`
      : `Invitation ${renewed ? "resent" : "sent"} to ${result.email}. They already have a GFT Connect login, so the link went only to their email.`;
  }
  if (failed) {
    return `Invitation ${renewed ? "renewed" : "created"} for ${result.email}, but email was not delivered. Share the enrollment link below (copy, email, or WhatsApp).`;
  }
  return `Invitation ${renewed ? "resent" : "sent"} to ${result.email}.`;
}
