import { sessionHasPermission, type AuthSession } from "./authSession";

export const PRIVATE_DETAILS_NOTE =
  "Your role can't view home address, passport, visa, photo ID, I9, or work authorization details. Ask a company admin if you need access.";

export function canReadPrivateDetails(session: AuthSession | null): boolean {
  return sessionHasPermission(session, "workforce.private.read");
}
