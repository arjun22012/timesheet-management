import { describe, expect, it } from "vitest";

import { formatEin, isValidEin, passwordPolicyErrors } from "./passwordPolicy";

describe("passwordPolicyErrors", () => {
  it("accepts a policy-compliant password", () => {
    expect(passwordPolicyErrors("AcmeCo-912!")).toEqual([]);
  });

  it("lists every missing rule", () => {
    const errors = passwordPolicyErrors("abc");
    expect(errors).toContain("Password must be at least 8 characters.");
    expect(errors).toContain("Password must include at least one uppercase letter.");
    expect(errors).toContain("Password must include at least three numbers.");
    expect(errors).toContain("Password must include at least one special character.");
  });
});

describe("EIN helpers", () => {
  it("formats 9 digits as XX-XXXXXXX", () => {
    expect(formatEin("123456789")).toBe("12-3456789");
    expect(isValidEin("12-3456789")).toBe(true);
  });

  it("rejects incomplete EIN", () => {
    expect(isValidEin("12-345")).toBe(false);
  });
});
