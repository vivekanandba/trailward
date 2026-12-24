/**
 * A remote photo at the size it is shown (spec 06): a Wikimedia rendition, then
 * the original if the rendition fails, then `onFail`.
 */
import { useState, type ImgHTMLAttributes } from "react";
import { photoSrcSet, photoUrl } from "../lib/photo";

interface PhotoProps extends Omit<
  ImgHTMLAttributes<HTMLImageElement>,
  "src" | "srcSet" | "loading" | "onError"
> {
  url: string;
  alt: string;
  /** Rendition widths, smallest first; more than one needs `sizes`. */
  widths: readonly number[];
  /** Neither the rendition nor the original loaded. */
  onFail?(): void;
}

export default function Photo({ url, widths, sizes, onFail, ...rest }: PhotoProps) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const src = failedUrl === url ? url : photoUrl(url, widths[0]);
  const srcSet = src !== url && widths.length > 1 ? photoSrcSet(url, widths) : undefined;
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
      onError={() => (src === url ? onFail?.() : setFailedUrl(url))}
    />
  );
}
