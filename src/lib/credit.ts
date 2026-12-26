/**
 * Photo credits name the author, but this is a public repo and the author field
 * on Commons is free text: one held an email address (spec 31). Removed where a
 * credit is built and again on the dataset, and refused by validate-data. A link
 * is never touched: a file name may hold an @.
 */
import type { Trek } from "./trek";

const LINK = /(https?:\/\/\S+)/; // captured, so split keeps the links at odd places
const EMAIL = String.raw`(?:mailto:)?[\w.+%-]+@[\w-]+(?:\.[\w-]+)+`;
const ADDRESS = new RegExp(EMAIL, "i");
const ADDRESSES = new RegExp(String.raw`\s*(?:\(${EMAIL}\)|<${EMAIL}>|${EMAIL})`, "gi");

export const hasEmail = (credit: string): boolean =>
  credit.split(LINK).some((part, i) => i % 2 === 0 && ADDRESS.test(part));

export const withoutEmail = (credit: string): string =>
  credit
    .split(LINK)
    .map((part, i) => (i % 2 === 0 ? part.replace(ADDRESSES, "") : part))
    .join("");

/** Every photo a record shows. */
export const photosOf = (t: Trek) => [...(t.image ? [t.image] : []), ...(t.gallery ?? [])];
