import { describe, expect, it } from "vitest";

import type { StaffInviteResult } from "./api";
import { invitationNotice } from "./invitationNotice";

function invited(extra: Partial<StaffInviteResult>): StaffInviteResult {
  return {
    membership_id: "mem-new",
    email: "new@example.com",
    role: "WORKER",
    role_code: "WORKER",
    role_label: "Worker",
    status: "INVITED",
    invitation_preview: null,
    invite_url: null,
    email_sent: true,
    ...extra,
  };
}

describe("invitationNotice", () => {
  it("offers the link to copy for a new person when email fails", () => {
    expect(invitationNotice(invited({}))).toBe("Invitation sent to new@example.com.");
    expect(invitationNotice(invited({}), true)).toBe("Invitation resent to new@example.com.");
    expect(invitationNotice(invited({ email_sent: false }))).toMatch(
      /Share the enrollment link below/,
    );
  });

  it("never offers a link for someone who already has a login", () => {
    const sent = invitationNotice(invited({ link_by_email_only: true }), true);
    expect(sent).toMatch(/went only to their email/);
    const failed = invitationNotice(invited({ link_by_email_only: true, email_sent: false }));
    expect(failed).toMatch(/could not be sent.*can't be shown here.*Resend/);
    expect(`${sent} ${failed}`).not.toMatch(/Share the enrollment link/);
  });
});
