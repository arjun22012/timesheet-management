import { afterEach, describe, expect, it } from "vitest";

import { formatIsoDateUsa, formatTimestampDateUsa } from "./format";

const originalZone = process.env.TZ;

describe("upload dates", () => {
  afterEach(() => {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  });

  it.each(["Asia/Kolkata", "America/New_York", "America/Los_Angeles", "UTC"])(
    "shows the New York date when the browser is in %s",
    (zone) => {
      process.env.TZ = zone;
      expect(formatTimestampDateUsa("2026-12-29T19:10:00Z")).toBe("12/29/2026");
      expect(formatTimestampDateUsa("2026-12-30T02:30:00+00:00")).toBe("12/29/2026");
      expect(formatTimestampDateUsa("2026-12-30T02:30:00.123456")).toBe("12/29/2026");
      expect(formatTimestampDateUsa(new Date("2026-12-30T02:30:00Z"))).toBe("12/29/2026");
    },
  );

  it("changes day at New York midnight in winter and summer", () => {
    expect(formatTimestampDateUsa("2026-12-30T04:59:59Z")).toBe("12/29/2026");
    expect(formatTimestampDateUsa("2026-12-30T05:00:00Z")).toBe("12/30/2026");
    expect(formatTimestampDateUsa("2026-07-02T03:59:59Z")).toBe("07/01/2026");
    expect(formatTimestampDateUsa("2026-07-02T04:00:00Z")).toBe("07/02/2026");
  });

  it("leaves text it cannot read unchanged", () => {
    expect(formatTimestampDateUsa("not a date")).toBe("not a date");
  });

  it("never shifts a calendar date", () => {
    process.env.TZ = "America/Los_Angeles";
    expect(formatIsoDateUsa("2027-01-31")).toBe("01/31/2027");
  });
});
