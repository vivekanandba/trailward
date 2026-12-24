import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import ErrorBoundary from "./ErrorBoundary";

function Broken(): never {
  throw new Error("boom");
}

describe("ErrorBoundary (spec 33)", () => {
  it("shows its children while they work", () => {
    render(<ErrorBoundary>fine</ErrorBoundary>);
    expect(screen.getByText("fine")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("offers a way on, instead of a blank page, when rendering throws", () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // React's own report
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
    // Without the query: the view that broke must not come back with it.
    expect(screen.getByRole("link", { name: "Start over" })).toHaveAttribute(
      "href",
      import.meta.env.BASE_URL,
    );
    vi.restoreAllMocks();
  });
});

// main.tsx has no test of its own; without this the boundary could be unused.
it("main.tsx renders the app inside the boundary", async () => {
  const { readFileSync } = await import("node:fs");
  const main = readFileSync("src/main.tsx", "utf8");
  expect(main).toMatch(/<ErrorBoundary>\s*<App \/>\s*<\/ErrorBoundary>/);
});
