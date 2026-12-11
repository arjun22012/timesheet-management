import { describe, expect, it } from "vitest";

import { normalizeWorkerDisplayLabel, workerLabel } from "./workerLabel";

describe("workerLabel", () => {
  it("is permanently consultant", () => {
    expect(workerLabel()).toBe("consultant");
    expect(normalizeWorkerDisplayLabel(undefined)).toBe("consultant");
    expect(normalizeWorkerDisplayLabel("employee")).toBe("consultant");
    expect(normalizeWorkerDisplayLabel("worker")).toBe("consultant");
    expect(workerLabel("employee")).toBe("consultant");
  });

  it("supports plural and capitalize", () => {
    expect(workerLabel(undefined, { plural: true })).toBe("consultants");
    expect(workerLabel(undefined, { capitalize: true })).toBe("Consultant");
    expect(workerLabel(undefined, { plural: true, capitalize: true })).toBe(
      "Consultants",
    );
  });
});
