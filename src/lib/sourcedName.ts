/**
 * Which of a source's own names a pin is shown under (spec 31). The map's text
 * is English, and search folds Latin letters only, so a name the source also
 * gives in Latin letters is the one shown and the original script is kept as an
 * alternate name. Nothing here transliterates: a place whose source has no
 * Latin name keeps the name it has.
 */

/** Has at least one Latin letter ("Kumāra", "Peak 1075"), not digits or marks alone. */
export const hasLatin = (s: string): boolean => /\p{Script=Latin}/u.test(s);

/** Has at least one letter, and none of them Latin ("कळसूबाई", not "1075"). */
export const onlyOtherScript = (s: string): boolean => /\p{L}/u.test(s) && !hasLatin(s);

const clean = (s: unknown): string | undefined =>
  typeof s === "string" && s.trim() ? s.trim() : undefined;

/** An OSM element's Latin name, from the tags that state one: `name:en`, `int_name`. */
export function osmLatinName(tags: Record<string, unknown>): string | undefined {
  return [tags["name:en"], tags.int_name].map(clean).find((n) => n !== undefined && hasLatin(n));
}

const ALT_MAX = 60; // the data model's limit on one alternate name (spec 01)

const same = (a: string, b: string): boolean =>
  a.normalize("NFC").trim().toLowerCase() === b.normalize("NFC").trim().toLowerCase();

/** `names` added to `alt`: no blanks, repeats, over-long names or the shown name itself. */
export function withAltNames(
  shown: string,
  alt: readonly string[] | undefined,
  names: readonly (string | undefined)[],
): string[] | undefined {
  const out: string[] = [];
  for (const n of [...(alt ?? []), ...names]) {
    const c = clean(n);
    if (!c || c.length > ALT_MAX || same(c, shown) || out.some((o) => same(o, c))) continue;
    out.push(c);
  }
  return out.length > 0 ? out : undefined;
}

/**
 * The name to show and what to keep beside it. The source's Latin name is used
 * only when its main name is in another script: "Anai Mudi" with a `name:en` of
 * "Anamudi" is already readable, and which spelling is right is not ours to pick.
 */
export function shownName(
  name: string,
  latin: string | undefined,
): { name: string; altNames?: string[] } {
  if (!latin || !onlyOtherScript(name)) return { name };
  const altNames = withAltNames(latin, undefined, [name]);
  return altNames ? { name: latin, altNames } : { name: latin };
}
