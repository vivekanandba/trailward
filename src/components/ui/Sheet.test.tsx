import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { Sheet } from "./Sheet";

function Harness({ start = 0, onSnap }: { start?: number; onSnap?(i: number): void }) {
  const [snap, setSnap] = useState(start);
  return (
    <Sheet
      snap={snap}
      onSnapChange={(i) => {
        onSnap?.(i);
        setSnap(i);
      }}
      autoFocus={false}
      labelledBy="t"
    >
      <h2 id="t">Results</h2>
    </Sheet>
  );
}

describe("Sheet handle from the keyboard (spec 37)", () => {
  for (const key of ["{Enter}", " "]) {
    it(`${key === " " ? "Space" : "Enter"} opens the sheet a step, and from the top returns it`, async () => {
      const onSnap = vi.fn();
      render(<Harness onSnap={onSnap} />);
      screen.getByRole("button", { name: "Resize panel" }).focus();
      await userEvent.keyboard(key);
      await userEvent.keyboard(key);
      await userEvent.keyboard(key);
      expect(onSnap.mock.calls.map(([i]) => i)).toEqual([1, 2, 0]);
    });
  }

  it("arrow keys still move one step", async () => {
    const onSnap = vi.fn();
    render(<Harness start={1} onSnap={onSnap} />);
    screen.getByRole("button", { name: "Resize panel" }).focus();
    await userEvent.keyboard("{ArrowUp}{ArrowDown}");
    expect(onSnap.mock.calls.map(([i]) => i)).toEqual([2, 1]);
  });
});
