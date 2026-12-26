import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Trek } from "../lib/trek";
import Panel from "./Panel";
import TrekDetailOnDemand from "./TrekDetailOnDemand";

// The chunk is driven by hand: what matters here is what the panel shows
// before it arrives, when it cannot, and after.
const chunk = vi.hoisted(() => ({ ready: vi.fn(), load: vi.fn() }));
vi.mock("../lib/trekDetailChunk", () => ({ trekDetailChunk: chunk }));

const trek: Trek = {
  id: "skandagiri",
  name: "Skandagiri",
  lat: 13.5,
  lng: 77.69,
  tier: "curated",
  sources: [],
  verified: true,
};
const Loaded = ({ trek: t }: { trek: Trek }) => (
  <div>
    <h2 id="trek-detail-title">{t.name}</h2>
    <p>every detail</p>
  </div>
);

let arrive: (c: typeof Loaded) => void;
let fail: (e: Error) => void;
const onClose = vi.fn();

const open = () =>
  render(
    <Panel onClose={onClose} labelledBy="trek-detail-title" modal={false}>
      <TrekDetailOnDemand
        trek={trek}
        origin={{ id: "blr", name: "Bengaluru", lat: 12.97, lng: 77.59 }}
        onClose={onClose}
      />
    </Panel>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  chunk.ready.mockReturnValue(undefined);
  chunk.load.mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        arrive = resolve;
        fail = reject;
      }),
  );
});

describe("TrekDetailOnDemand (spec 06)", () => {
  it("shows the panel at once when the code is already here: no loading state", () => {
    chunk.ready.mockReturnValue(Loaded);
    open();
    expect(screen.getByText("every detail")).toBeInTheDocument();
    expect(chunk.load).not.toHaveBeenCalled();
  });

  it("names the dialog, takes focus and says it is loading, then fills in", async () => {
    open();
    const dialog = screen.getByRole("dialog", { name: "Skandagiri" });
    expect(dialog).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Loading the details…");
    await act(async () => arrive(Loaded));
    expect(screen.getByText("every detail")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(dialog).toHaveFocus();
  });

  it("can be closed while it loads", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Close details" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not drop focus when the button holding it is replaced", async () => {
    open();
    screen.getByRole("button", { name: "Close details" }).focus();
    await act(async () => arrive(Loaded));
    expect(screen.getByRole("dialog")).toHaveFocus();
  });

  it("does not take focus from someone who has gone elsewhere", async () => {
    render(<button>elsewhere</button>);
    open();
    screen.getByRole("button", { name: "elsewhere" }).focus();
    await act(async () => arrive(Loaded));
    expect(screen.getByRole("button", { name: "elsewhere" })).toHaveFocus();
  });

  it("says so in the same live region when the code cannot load", async () => {
    open();
    const status = screen.getByRole("status");
    await act(async () => fail(new TypeError("404")));
    expect(screen.getByRole("status")).toBe(status); // so the change is announced
    expect(status).toHaveTextContent(/didn't load/);
    expect(chunk.load).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Close details" })).toBeInTheDocument();
  });

  it("reloads only when asked to", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    open();
    await act(async () => fail(new TypeError("404")));
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reload the page" }));
    expect(reload).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
