import { describe, expect, it } from "vitest";

import { normalizeWorkerDisplayLabel, workerLabel } from "./workerLabel";

describe("workerLabel", () => {
  it("defaults to employee", () => {
    expect(workerLabel()).toBe("employee");
    expect(normalizeWorkerDisplayLabel(undefined)).toBe("employee");
    expect(normalizeWorkerDisplayLabel("worker")).toBe("employee");
  });

  it("supports consultant and plural/capitalize", () => {
    expect(workerLabel("consultant")).toBe("consultant");
    expect(workerLabel("consultant", { plural: true })).toBe("consultants");
    expect(workerLabel("employee", { capitalize: true })).toBe("Employee");
    expect(workerLabel("consultant", { plural: true, capitalize: true })).toBe("Consultants");
  });

  it("lets a context prop override the tenant setting", () => {
    expect(workerLabel("employee", { label: "consultant" })).toBe("consultant");
  });
});
