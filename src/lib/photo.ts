/**
 * Photo renditions (spec 06). The dataset stores whatever URL its source gave,
 * often a multi-megabyte original, and a 40 px thumb must not download that.
 * `photoUrl` rewrites a Wikimedia URL to one of the widths Wikimedia serves, at
 * render time, so records already baked benefit. Pure: no request is made.
 */

/**
 * The widths Wikimedia serves to other sites. Any other is refused: 400, "Use
 * thumbnail sizes listed on https://w.wiki/GHai" (checked 2026-12-24), or 429.
 * https://www.mediawiki.org/wiki/Common_thumbnail_sizes
 */
export const WIKIMEDIA_WIDTHS = [20, 40, 60, 120, 250, 330, 500, 960, 1280, 1920, 3840] as const;

/** What Wikimedia wraps round `<width>px-<file>` for each kind of original. */
const RENDITION_NAME: Record<string, (width: number, file: string) => string> = {
  jpg: (w, f) => `${w}px-${f}`,
  jpeg: (w, f) => `${w}px-${f}`,
  png: (w, f) => `${w}px-${f}`,
  gif: (w, f) => `${w}px-${f}`,
  webp: (w, f) => `${w}px-${f}`,
  svg: (w, f) => `${w}px-${f}.png`,
  tif: (w, f) => `lossy-page1-${w}px-${f}.jpg`,
  tiff: (w, f) => `lossy-page1-${w}px-${f}.jpg`,
};

/**
 * The URL of a rendition at least `width` pixels wide (rounded up to a permitted
 * width). An original narrower than that is safe to ask for: Wikimedia answers
 * with the image at its own size. A URL we cannot rewrite with certainty comes
 * back unchanged.
 */
export function photoUrl(url: string, width: number): string {
  const w = WIKIMEDIA_WIDTHS.find((step) => step >= width) ?? 3840;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (u.hostname === "commons.wikimedia.org") {
    return u.pathname.startsWith("/wiki/Special:FilePath/")
      ? `https://${u.hostname}${u.pathname}?width=${w}`
      : url;
  }
  if (u.hostname !== "upload.wikimedia.org" && u.hostname !== "thumb.wikimedia.org") return url;

  // /wikipedia/<wiki>/[thumb/]<a>/<ab>/<file>[/<rendition>]
  const m =
    /^(\/wikipedia\/[a-z-]+)\/(thumb\/)?([0-9a-f]\/[0-9a-f]{2})\/([^/]+)(?:\/([^/]+))?$/.exec(
      u.pathname,
    );
  if (!m) return url;
  const [, wiki, thumb, hash, file, rendition] = m;
  if (Boolean(thumb) !== Boolean(rendition)) return url;
  let name: string | undefined;
  if (rendition) {
    // Keep the name Wikimedia chose (a page prefix, "thumbnail.jpg" for a very
    // long file name) and change only the width.
    if (/^(?:[a-z0-9-]+-)?\d+px-/.test(rendition)) name = rendition.replace(/\d+px-/, `${w}px-`);
  } else {
    name = RENDITION_NAME[file.split(".").pop()!.toLowerCase()]?.(w, file);
  }
  return name ? `https://${u.hostname}${wiki}/thumb/${hash}/${file}/${name}` : url;
}

/** A `srcset` over `widths`, or undefined when the URL has no renditions. */
export function photoSrcSet(url: string, widths: readonly number[]): string | undefined {
  if (photoUrl(url, widths[0]) === url) return undefined;
  return widths.map((w) => `${photoUrl(url, w)} ${w}w`).join(", ");
}
