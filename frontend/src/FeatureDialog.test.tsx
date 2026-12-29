import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { FeatureDialog } from "./FeatureWorkspace";

afterEach(() => vi.unstubAllGlobals());

function openDialog() {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  render(
    <FeatureDialog open title="Edit" onClose={vi.fn()}>
      <input aria-label="First" />
      <input aria-label="Second" />
    </FeatureDialog>,
  );
  return () => act(() => frames.forEach((callback) => callback(0)));
}

it("puts the cursor in the first field when it opens", () => {
  openDialog()();
  expect(screen.getByLabelText("First")).toHaveFocus();
});

it("leaves the cursor in a field someone already reached", () => {
  const nextFrame = openDialog();
  screen.getByLabelText("Second").focus();
  nextFrame();
  expect(screen.getByLabelText("Second")).toHaveFocus();
});
