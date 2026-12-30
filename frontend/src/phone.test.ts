import { describe, expect, it } from "vitest";

import { isSavedPhone, parseStoredPhone, phoneRule, toE164 } from "./phone";

describe("phone country format", () => {
  it("defaults stored E.164 numbers to the matching country", () => {
    expect(parseStoredPhone("+15125550100")).toEqual({
      country: "US",
      national: "(512) 555-0100",
      e164: "+15125550100",
    });
    expect(parseStoredPhone("+442071234567").country).toBe("GB");
  });

  it("converts a USA national number to E.164", () => {
    expect(toE164("(512) 555-0100", "US")).toBe("+15125550100");
    expect(toE164("5125550100", "US")).toBe("+15125550100");
    expect(toE164("123", "US")).toBeNull();
  });

  it("converts a United Kingdom national number to E.164", () => {
    expect(toE164("020 7123 4567", "GB")).toBe("+442071234567");
    expect(toE164("020 7123 4567", "US")).toBeNull();
  });

  it("keeps historical short profile phones visible and unsaved as E.164", () => {
    expect(parseStoredPhone("555-0100")).toMatchObject({
      country: "US",
      national: "555-0100",
      e164: null,
    });
    expect(isSavedPhone("555-0100")).toBe(false);
    expect(phoneRule("US")).toMatch(/United States/);
  });
});
