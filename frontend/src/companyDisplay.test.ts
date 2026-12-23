import { describe, expect, it } from "vitest";

import { companyAliasLabel, isEinCompanyLabel, membershipAlias } from "./companyDisplay";

describe("company alias display", () => {
  it("keeps a stored alias such as GFT", () => {
    expect(companyAliasLabel("GFT")).toBe("GFT");
    expect(companyAliasLabel("  GenFusion  ")).toBe("GenFusion");
  });

  it("falls back to Company when the alias is missing", () => {
    expect(companyAliasLabel("")).toBe("Company");
    expect(companyAliasLabel("   ")).toBe("Company");
    expect(companyAliasLabel(null)).toBe("Company");
  });

  it("does not treat an EIN label as the alias", () => {
    expect(isEinCompanyLabel("EIN-123456789")).toBe(true);
    expect(isEinCompanyLabel("ein-123456789")).toBe(true);
    expect(companyAliasLabel("EIN-123456789")).toBe("Company");
    expect(companyAliasLabel("ein-123456789")).toBe("Company");
    expect(companyAliasLabel("GFT")).toBe("GFT");
  });

  it("reads the alias from memberships for the active slug", () => {
    expect(
      membershipAlias(
        [{ tenant_slug: "workspace", tenant_name: "GFT" }],
        "workspace",
      ),
    ).toBe("GFT");
    expect(membershipAlias([], "workspace")).toBeNull();
  });
});
