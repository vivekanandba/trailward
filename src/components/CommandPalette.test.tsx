import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, createEvent, fireEvent, cleanup, waitFor } from "@testing-library/react";
import CommandPalette from "./CommandPalette";
import type { IndexEntry } from "../lib/search";

afterEach(cleanup);

const INDEX: IndexEntry[] = [
  { id: "kumara", name: "Kumara Parvatha", lat: 12.66, lng: 75.6, score: 0.9 },
  { id: "skanda", name: "Skandagiri", lat: 13.5, lng: 77.69, score: 0.8 },
  { id: "nandi", name: "Nandi Hills", lat: 13.37, lng: 77.68, score: 0.7 },
];

function setup(overrides: Partial<Parameters<typeof CommandPalette>[0]> = {}) {
  const onChoose = vi.fn();
  const onClose = vi.fn();
  const utils = render(
    <CommandPalette
      open
      onClose={onClose}
      onChoose={onChoose}
      loadIndex={async () => INDEX}
      {...overrides}
    />,
  );
  return { onChoose, onClose, ...utils };
}

describe("CommandPalette (spec 38)", () => {
  it("renders nothing when closed — no DOM cost, no behaviour to go wrong", () => {
    const { container } = render(
      <CommandPalette
        open={false}
        onClose={vi.fn()}
        onChoose={vi.fn()}
        loadIndex={async () => []}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("exposes a labelled modal dialog with a combobox", async () => {
    setup();
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByRole("combobox")).toHaveFocus();
  });

  it("searches the index and shows matches", async () => {
    setup();
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "kumara" } });
    await waitFor(() =>
      expect(screen.getByRole("option", { name: /Kumara Parvatha/ })).toBeVisible(),
    );
    expect(screen.queryByRole("option", { name: /Nandi/ })).toBeNull();
  });

  it("moves the active row with the arrow keys and chooses with Enter", async () => {
    const { onChoose } = setup();
    const input = await screen.findByRole("combobox");
    fireEvent.change(input, { target: { value: "i" } }); // matches several
    await waitFor(() => expect(screen.getAllByRole("option").length).toBeGreaterThan(1));

    const first = screen.getAllByRole("option")[0];
    expect(first).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    await waitFor(() =>
      expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true"),
    );
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChoose).toHaveBeenCalledOnce();
  });

  it("closes on Escape", async () => {
    const { onClose } = setup();
    fireEvent.keyDown(await screen.findByRole("combobox"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  // The app keeps the palette rendered and flips `open`, so every test that
  // renders it already open misses what a person actually does.
  it("opened from closed: Escape closes it and focus goes back to the opener", async () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    const onClose = vi.fn();
    const props = { onClose, onChoose: vi.fn(), loadIndex: async () => INDEX };
    const { rerender } = render(<CommandPalette open={false} {...props} />);
    rerender(<CommandPalette open {...props} />);
    const input = await screen.findByRole("combobox");
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    rerender(<CommandPalette open={false} {...props} />);
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it("tells assistive tech which result is active", async () => {
    setup();
    const input = await screen.findByRole("combobox");
    expect(input).not.toHaveAttribute("aria-activedescendant");
    expect(input).not.toHaveAttribute("aria-controls"); // no list yet to point at
    fireEvent.change(input, { target: { value: "i" } });
    const options = await screen.findAllByRole("option");
    expect(input).toHaveAttribute("aria-controls", screen.getByRole("listbox").id);
    expect(input).toHaveAttribute("aria-activedescendant", options[0].id);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(options[1].id).not.toBe(options[0].id);
    expect(input).toHaveAttribute("aria-activedescendant", options[1].id);
  });

  it("follows a pointer that moves, not rows that move under a resting one", async () => {
    setup();
    const input = await screen.findByRole("combobox");
    fireEvent.change(input, { target: { value: "a" } });
    const rows = await screen.findAllByRole("option");
    const button = (i: number) => rows[i].querySelector("button")!;
    // jsdom has no movementX, so say what a browser would.
    const move = (i: number, movementX: number) => {
      const e = createEvent.mouseMove(button(i));
      Object.defineProperties(e, { movementX: { value: movementX }, movementY: { value: 0 } });
      fireEvent(button(i), e);
    };
    // Rows that appear or scroll under a still mouse.
    fireEvent.mouseEnter(button(2));
    move(2, 0);
    expect(rows[0]).toHaveAttribute("aria-selected", "true");
    move(1, -1);
    expect(rows[1]).toHaveAttribute("aria-selected", "true");
  });

  it("leaves Enter and the arrows to an input method while it is composing", async () => {
    const { onChoose } = setup();
    const input = await screen.findByRole("combobox");
    fireEvent.change(input, { target: { value: "a" } });
    const rows = await screen.findAllByRole("option");
    fireEvent.keyDown(input, { key: "ArrowDown", isComposing: true });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(onChoose).not.toHaveBeenCalled();
    expect(rows[0]).toHaveAttribute("aria-selected", "true");
  });

  it("scrolls the active row into view", async () => {
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function () {
      scrolled.push(this.id);
    };
    try {
      setup();
      const input = await screen.findByRole("combobox");
      fireEvent.change(input, { target: { value: "a" } });
      const rows = await screen.findAllByRole("option");
      fireEvent.keyDown(input, { key: "ArrowDown" });
      expect(scrolled).toEqual([rows[1].id]);
    } finally {
      // jsdom has none of its own to put back.
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("an arrow pressed before the names load still leaves the first one active", async () => {
    let load: (i: IndexEntry[]) => void = () => {};
    setup({ loadIndex: () => new Promise((done) => (load = done)) });
    const input = await screen.findByRole("combobox");
    fireEvent.change(input, { target: { value: "a" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    load(INDEX);
    expect((await screen.findAllByRole("option"))[0]).toHaveAttribute("aria-selected", "true");
  });

  it("announces how many results there are, from an element already on the page", async () => {
    setup();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("");
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "kumara" } });
    await waitFor(() => expect(status).toHaveTextContent("1 result"));
    fireEvent.change(input, { target: { value: "a" } });
    expect(status).toHaveTextContent("3 results");
    expect(status).toBeInTheDocument(); // updated, not replaced
  });

  it("says so when the index cannot be loaded, instead of looking broken", async () => {
    setup({ loadIndex: async () => Promise.reject(new Error("offline")) });
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "kumara" } });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/couldn't load/i));
  });

  it("offers a concrete suggestion when nothing matches", async () => {
    setup();
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "zzzzz" } });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/nothing matches/i));
  });

  it("offers the nearest names as buttons when nothing matches (spec 44 R12)", async () => {
    const { onChoose } = setup();
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "skandagri" } });
    const near = await screen.findByRole("button", { name: "Skandagiri" });
    expect(screen.getByRole("status")).toHaveTextContent(/did you mean/i);
    fireEvent.click(near);
    expect(onChoose).toHaveBeenCalledWith(INDEX[1]);
  });

  it("offers a name several peaks share once, as a search for all of them", async () => {
    const shared: IndexEntry[] = [
      { id: "nk-1", name: "Nalla Konda", lat: 14, lng: 78, score: 0.5 },
      { id: "nk-2", name: "Nalla Konda", lat: 15, lng: 79, score: 0.4 },
      { id: "nk-3", name: "Nalla Konda", lat: 16, lng: 80, score: 0.3 },
    ];
    const { onChoose } = setup({ loadIndex: async () => shared });
    const box = await screen.findByRole("combobox");
    fireEvent.change(box, { target: { value: "Nalla Kondaa" } });
    const offers = await screen.findAllByRole("button", { name: /Nalla Konda/ });
    expect(offers).toHaveLength(1); // not three identical buttons
    expect(offers[0]).toHaveTextContent("(3 peaks)");
    offers[0].focus(); // a real press focuses the button; fireEvent does not
    fireEvent.click(offers[0]);
    expect(onChoose).not.toHaveBeenCalled();
    expect(box).toHaveValue("Nalla Konda"); // the search now lists all three
    // The pressed button is gone; without the caret back, Escape reaches nothing.
    expect(box).toHaveFocus();
  });

  it("offers none when nothing is close: a guess is not an answer", async () => {
    setup();
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "zzzzz" } });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/nothing matches/i));
    expect(
      screen.queryByRole("button", { name: /Skandagiri|Nandi|Kumara/ }),
    ).not.toBeInTheDocument();
  });
});
