/**
 * A remote photo at the size it is shown (spec 06). A large photo whose
 * rendition fails tries the original once. A thumb (one width) never does: a
 * list of originals is megabytes. With nothing left to try it shows nothing.
 */
import { useState, type ImgHTMLAttributes } from "react";
import { photoSrcSet, photoUrl } from "../lib/photo";

interface PhotoProps extends Omit<
  ImgHTMLAttributes<HTMLImageElement>,
  "src" | "srcSet" | "loading" | "onError"
> {
  url: string;
  alt: string;
  /** Rendition widths, smallest first. One is a thumb; more need `sizes`. */
  widths: readonly number[];
  /** Nothing loaded. */
  onFail?(): void;
}

export default function Photo({ url, widths, sizes, onFail, ...rest }: PhotoProps) {
  const [failed, setFailed] = useState({ url, count: 0 });
  const rendition = photoUrl(url, widths[0]);
  const sources = widths.length > 1 && rendition !== url ? [rendition, url] : [rendition];
  const tried = failed.url === url ? failed.count : 0;
  const src = sources[tried];
  if (!src) return null;
  const srcSet = sources[tried + 1] && photoSrcSet(url, widths);
  return (
    <img
      // A new element per source: an error from the last one cannot count
      // against this one.
      key={src}
      {...rest}
      // Before src, so the browser never starts an eager or 1x request first.
      loading="lazy"
      sizes={srcSet && sizes}
      srcSet={srcSet}
      src={src}
      onError={() => {
        setFailed({ url, count: tried + 1 });
        if (!sources[tried + 1]) onFail?.();
      }}
    />
  );
}
