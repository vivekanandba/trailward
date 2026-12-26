import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import Photo from "./Photo";

const ORIGINAL = "https://upload.wikimedia.org/wikipedia/commons/a/a8/Skandagiri.jpg";
const at = (w: number) =>
  `https://upload.wikimedia.org/wikipedia/commons/thumb/a/a8/Skandagiri.jpg/${w}px-Skandagiri.jpg`;
const img = (c: HTMLElement) => c.querySelector("img")!;

describe("Photo (spec 06 — photo renditions)", () => {
  it("loads lazily, at the smallest width given, with the rest in srcset", () => {
    const { container } = render(<Photo url={ORIGINAL} alt="" widths={[500, 960]} sizes="20rem" />);
    expect(img(container)).toHaveAttribute("loading", "lazy");
    expect(img(container)).toHaveAttribute("src", at(500));
    expect(img(container)).toHaveAttribute("srcset", `${at(500)} 500w, ${at(960)} 960w`);
    expect(img(container)).toHaveAttribute("sizes", "20rem");
  });

  it("falls back to the original once, and only then reports failure", () => {
    const onFail = vi.fn();
    const { container } = render(
      <Photo url={ORIGINAL} alt="" widths={[500, 960]} sizes="20rem" onFail={onFail} />,
    );
    fireEvent.error(img(container));
    expect(img(container)).toHaveAttribute("src", ORIGINAL);
    expect(img(container)).not.toHaveAttribute("srcset");
    expect(onFail).not.toHaveBeenCalled();
    fireEvent.error(img(container));
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(img(container)).toBeNull();
  });

  it("never asks for the original for a thumb: a refused rendition shows nothing", () => {
    const { container } = render(<Photo url={ORIGINAL} alt="" widths={[120]} />);
    fireEvent.error(img(container));
    expect(img(container)).toBeNull();
  });

  it("gives each source its own element, so a late error cannot count against the next", () => {
    const { container, rerender } = render(<Photo url={ORIGINAL} alt="" widths={[120]} />);
    const first = img(container);
    rerender(<Photo url={ORIGINAL.replace(/Skandagiri/, "Other")} alt="" widths={[120]} />);
    expect(img(container)).not.toBe(first);
  });

  it("tries the rendition again for the next photo", () => {
    const { container, rerender } = render(<Photo url={ORIGINAL} alt="" widths={[120]} />);
    fireEvent.error(img(container));
    rerender(<Photo url={ORIGINAL.replace(/Skandagiri/, "Other")} alt="" widths={[120]} />);
    expect(img(container).getAttribute("src")).toContain("/120px-Other.jpg");
  });

  it("reports failure at once when the URL has no rendition to fall back from", () => {
    const onFail = vi.fn();
    const { container } = render(
      <Photo url="https://example.org/a.jpg" alt="" widths={[120]} onFail={onFail} />,
    );
    fireEvent.error(img(container));
    expect(onFail).toHaveBeenCalledTimes(1);
  });
});
