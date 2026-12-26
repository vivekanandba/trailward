import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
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

  // TalkBack and other screen readers may send a click with a click count, with or
  // without the pointer events of a tap.
  it("a click steps the sheet however it arrives", async () => {
    const onSnap = vi.fn();
    render(<Harness onSnap={onSnap} />);
    const handle = screen.getByRole("button", { name: "Resize panel" });
    handle.setPointerCapture = vi.fn();
    fireEvent.click(handle, { detail: 1 });
    fireEvent.pointerDown(handle, { clientY: 100 });
    fireEvent.pointerUp(handle, { clientY: 100 });
    fireEvent.click(handle, { detail: 1 });
    expect(onSnap.mock.calls.map(([i]) => i)).toEqual([1, 2]);
  });

  it("the click that ends a drag does not add a step, and the next tap works", async () => {
    const onSnap = vi.fn();
    render(<Harness start={1} onSnap={onSnap} />);
    const handle = screen.getByRole("button", { name: "Resize panel" });
    handle.setPointerCapture = vi.fn();
    // A MouseEvent, because jsdom has no PointerEvent to carry clientY.
    const pointer = (type: string, clientY: number) =>
      fireEvent(handle, new MouseEvent(type, { bubbles: true, clientY }));
    pointer("pointerdown", 100);
    pointer("pointermove", 140);
    pointer("pointermove", 100);
    pointer("pointerup", 100);
    onSnap.mockClear(); // where the drag settled is sheetMath's business
    fireEvent.click(handle, { detail: 1 });
    expect(onSnap).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r));
    fireEvent.click(handle, { detail: 1 });
    expect(onSnap).toHaveBeenCalledTimes(1);
  });

  it("arrow keys still move one step", async () => {
    const onSnap = vi.fn();
    render(<Harness start={1} onSnap={onSnap} />);
    screen.getByRole("button", { name: "Resize panel" }).focus();
    await userEvent.keyboard("{ArrowUp}{ArrowDown}");
    expect(onSnap.mock.calls.map(([i]) => i)).toEqual([2, 1]);
  });
});
