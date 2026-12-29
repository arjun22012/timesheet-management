import { sessionHasPermission, type AuthSession } from "./authSession";

export const PRIVATE_DETAILS_NOTE =
  "Your role can't view passport, visa, or home address details. Ask a company admin if you need access.";

export function canReadPrivateDetails(session: AuthSession | null): boolean {
  return sessionHasPermission(session, "workforce.private.read");
}
