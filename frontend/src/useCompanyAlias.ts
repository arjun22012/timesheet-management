import { useQuery } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";

import { listMemberships } from "./api";
import { getAuthSession, setAuthSession, subscribeAuth } from "./authSession";
import { companyAliasLabel, membershipAlias } from "./companyDisplay";

function useSessionSnapshot() {
  return useSyncExternalStore(subscribeAuth, getAuthSession, () => null);
}

/** Alias for the signed-in company. Falls back to Company, never the EIN slug. */
export function useCompanyAlias(): string {
  const session = useSessionSnapshot();
  const memberships = useQuery({
    queryKey: ["auth-memberships", session?.email],
    queryFn: () => listMemberships(session!.email),
    enabled: Boolean(session?.email && session.tenantSlug && !session.isPlatformAdmin),
  });
  const alias = membershipAlias(memberships.data, session?.tenantSlug);

  useEffect(() => {
    const current = getAuthSession();
    if (!current?.tenantSlug || current.isPlatformAdmin || !alias) return;
    if (current.tenantName === alias) return;
    setAuthSession({ ...current, tenantName: alias });
  }, [alias]);

  if (!session?.tenantSlug || session.isPlatformAdmin) return "PLATFORM";
  return companyAliasLabel(alias || session.tenantName);
}
