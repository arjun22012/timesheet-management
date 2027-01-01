/** Company alias shown in signed-in chrome. Never fall back to the EIN slug. */

const EIN_LABEL = /^(?:ein-?)?\d{9}$/i;

export function isEinCompanyLabel(value: string | null | undefined): boolean {
  const compact = (value ?? "").trim().replace(/[\s-]/g, "");
  if (!compact) return false;
  return EIN_LABEL.test(compact) || /^ein\d{9}$/i.test(compact);
}

export function companyAliasLabel(alias: string | null | undefined): string {
  const trimmed = alias?.trim() ?? "";
  if (!trimmed || isEinCompanyLabel(trimmed)) return "Company";
  return trimmed;
}

export function membershipAlias(
  memberships: Array<{ tenant_slug: string | null; tenant_name: string | null }> | undefined,
  tenantSlug: string | null | undefined,
): string | null {
  if (!tenantSlug) return null;
  const match = memberships?.find((row) => row.tenant_slug === tenantSlug);
  const name = match?.tenant_name?.trim();
  return name || null;
}
