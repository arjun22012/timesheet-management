import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { FeatureHub } from "./FeatureWorkspace";

describe("FeatureHub disabled tiles", () => {
  it("does not call onSelect when a tile is disabled", () => {
    const onSelect = vi.fn();
    render(
      <FeatureHub
        tiles={[
          { id: "open", title: "Open tile", description: "Ready" },
          { id: "locked", title: "Locked tile", description: "Blocked", disabled: true, meta: "Locked" },
        ]}
        activeId={null}
        onSelect={onSelect}
      />,
    );

    const locked = screen.getByRole("listitem", { name: "Locked tile" });
    expect(locked).toBeDisabled();
    locked.click();
    expect(onSelect).not.toHaveBeenCalled();

    screen.getByRole("listitem", { name: "Open tile" }).click();
    expect(onSelect).toHaveBeenCalledWith("open");
  });
});
