/**
 * Are two spellings the same hill name? (spec 47 §B). Indian hill names reach
 * the map through many romanisations ("Savandurga", "Savanadurga", "Sāvandurg")
 * and several scripts, so equality is judged on a folded form. Deliberately
 * stricter than a fuzzy search: consonants must agree exactly, and only vowels,
 * which romanisation really does vary, may differ by a letter or two.
 *
 * Pure; every input may be hostile (an issue body, an OSM tag).
 */

const LATIN = "a-zA-Z\\u00C0-\\u024F\\u1E00-\\u1EFF";
/** Devanagari … Malayalam: nine blocks laid out alike, 0x80 apart. */
const INDIC = "\\u0900-\\u0D7F";

const ALLOWED_LATIN = new RegExp(`^[\\u0300-\\u036F${LATIN}0-9 .'-]+$`);
const ALLOWED_INDIC = new RegExp(`^[${INDIC}0-9 .'-]+$`);

/** One spelling of the same characters: compatibility forms, quotes, spaces. */
export function tidyName(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(/[‘’ʼʻ`´]/g, "'")
    .replace(/[‐-―]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** Accents off, lower case, or undefined when a letter is not a–z underneath. */
function plainLatin(name: string): string | undefined {
  const plain = name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
  return /^[a-z0-9 .'-]*$/.test(plain) ? plain : undefined;
}

/**
 * Why a suggested name can't be published as text, or undefined when it can.
 * One script only, so a Cyrillic "а" can't pass for a Latin one, and nothing
 * GitHub or a browser would read as markup, a mention or a link.
 */
export function nameTextError(raw: string): string | undefined {
  const name = tidyName(raw);
  const length = [...name].length;
  if (length < 3 || length > 60) return "the name must be 3–60 characters";
  if (/^unnamed/i.test(name)) return 'the name can\'t start with "Unnamed"';
  const latin = ALLOWED_LATIN.test(name) && plainLatin(name) !== undefined;
  const indic =
    ALLOWED_INDIC.test(name.replace(/\u200C|\u200D/g, "")) &&
    new Set([...name].filter((c) => c >= "ऀ" && c <= "ൿ").map(blockOf)).size === 1;
  if (!latin && !indic) {
    return "the name can use letters of one script (Latin or an Indian one), digits, spaces, hyphens, apostrophes and full stops only";
  }
  // "evil.example" would be made a link; "St. Mary's Hill" is a name.
  if (/\.(?! |$)/.test(name)) return "a full stop in the name must be followed by a space";
  if ((name.match(/\p{L}/gu) ?? []).length < 3) return "the name needs at least three letters";
  return undefined;
}

const blockOf = (c: string): number => c.codePointAt(0)! >> 7;
const TAMIL = blockOf("஀");
const BENGALI = blockOf("ঀ");
const MALAYALAM = blockOf("ഀ");
const GURMUKHI = blockOf("਀");

// Offsets within a block. Consonants carry an inherent "a" unless a vowel sign
// or virama follows.
const VOWELS = "a a i i u u ri l e e e ai o o o au".split(" "); // 05–14
const CONSONANTS = (
  "k kh g gh n ch chh j jh n t th d dh n t th d dh n n p ph b bh m " + "y r r l l zh v sh sh s h"
).split(" "); // 15–39
const SIGNS = "a i i u u ri ri e e e ai o o o au".split(" "); // 3E–4C
const CHILLU = "n n r l l k".split(" "); // Malayalam 7A–7F

/** Indic text in Latin letters, or undefined when a character is not known. */
export function romanise(text: string): string | undefined {
  let out = "";
  let inherent = false; // the last consonant still owes its "a"
  const flush = (): void => {
    if (inherent) out += "a";
    inherent = false;
  };
  for (const c of text.normalize("NFC")) {
    const cp = c.codePointAt(0)!;
    if (cp === 0x200c || cp === 0x200d) continue;
    if (cp < 0x0900 || cp > 0x0d7f) {
      flush();
      if (cp > 0x7f) return undefined;
      out += c;
      continue;
    }
    const block = blockOf(c);
    const o = cp & 0x7f;
    if (o >= 0x15 && o <= 0x39) {
      flush();
      out += CONSONANTS[o - 0x15];
      inherent = true;
    } else if (o >= 0x3e && o <= 0x4c) {
      out += SIGNS[o - 0x3e];
      inherent = false;
    } else if (o === 0x4d) {
      inherent = false;
    } else if (o >= 0x05 && o <= 0x14) {
      flush();
      out += VOWELS[o - 0x05];
    } else if (o === 0x01 || o === 0x02 || (block === GURMUKHI && o === 0x70)) {
      flush();
      out += "n";
    } else if (o >= 0x66 && o <= 0x6f) {
      flush();
      out += String(o - 0x66);
    } else if (block === BENGALI && (o === 0x70 || o === 0x71)) {
      flush();
      out += o === 0x70 ? "r" : "v";
      inherent = true;
    } else if (block === MALAYALAM && o >= 0x7a) {
      flush();
      out += CHILLU[o - 0x7a];
    } else if (o === 0x03 || o === 0x3c || o === 0x55 || o === 0x56 || o === 0x71) {
      // Visarga, nukta, length marks, addak: spelling detail, not a letter.
    } else {
      return undefined;
    }
  }
  flush();
  return out;
}

/** One form for the spellings romanisation treats as interchangeable. */
function fold(word: string): string {
  return word
    .replace(/ksh/g, "ks")
    .replace(/x/g, "ks")
    .replace(/t?chh?/g, "C")
    .replace(/ck/g, "k")
    .replace(/zh/g, "l")
    .replace(/ph/g, "f")
    .replace(/([kgjtdbs])h/g, "$1")
    .replace(/[cq]/g, "k")
    .replace(/C/g, "c")
    .replace(/f/g, "p")
    .replace(/w/g, "v")
    .replace(/z/g, "j")
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/m(?=[pb])/g, "n")
    .replace(/(.)\1+/g, "$1");
}

/** Tamil writes k/g, t/d, p/b and ch/s with one letter each. */
const tamilFold = (s: string): string =>
  s.replace(/g/g, "k").replace(/d/g, "t").replace(/b/g, "p").replace(/[jc]/g, "s");

const dropFinalA = (s: string): string => (s.length > 3 ? s.replace(/a$/, "") : s);
const foldWord = (w: string): string => dropFinalA(fold(w));

const words = (s: string): Set<string> => new Set(s.split(" ").map(foldWord));
/** Say "this is a hill" in English: they never tell two names apart. */
const ENGLISH = words("hill hills peak mount mt mountain fort rock summit the");
/** The same in Indian languages: "X Betta" and "X Durga" can be two hills. */
const NATIVE = words(
  "betta gudda gutta konda malai mala giri durga garh gad qila killa kote kota parvat " +
    "parvatam pahar pahad dongar tekdi tibba dhar",
);
const ATTACHED = /^(.{4,}?)(beta?|guda?|guta?|konda?|malai|giri|durga?|parvata?)$/;

interface NameKey {
  full: string;
  /** What is left without the word for "hill"; absent when nothing name-like is. */
  core?: string;
  native: Set<string>;
  /** How many words the name has. */
  words: number;
}

function keyOf(name: string): NameKey | undefined {
  const tidy = tidyName(name);
  const roman = /[ऀ-ൿ]/.test(tidy) ? romanise(tidy) : tidy;
  const plain = roman === undefined ? undefined : plainLatin(roman);
  if (!plain) return undefined;
  const tokens = plain.replace(/['.]/g, "").split(/[ -]+/).filter(Boolean).map(fold);
  if (tokens.length === 0) return undefined;
  const native = new Set<string>();
  const rest = tokens.filter((t) => {
    const w = dropFinalA(t);
    if (NATIVE.has(w)) native.add(w);
    return !NATIVE.has(w) && !ENGLISH.has(w);
  });
  let core = rest.join("");
  const attached = ATTACHED.exec(core);
  if (attached && native.size === 0) {
    core = attached[1];
    native.add(dropFinalA(attached[2]));
  }
  core = dropFinalA(core);
  return {
    full: dropFinalA(tokens.join("")),
    ...((core.match(/[a-z]/g) ?? []).length >= 3 ? { core } : {}),
    native,
    words: tokens.length,
  };
}

/**
 * Can this name disagree with another? "Hill" or "View 3" says nothing, and a
 * script this module can't read is no evidence of a different name either.
 */
export function isComparable(name: string): boolean {
  const k = keyOf(name);
  return k !== undefined && (k.core !== undefined || (k.words > 1 && k.native.size > 0));
}

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

const consonants = (s: string): string => s.replace(/[aeiou]+/g, "");

/** Equal, or differing only in vowels: one in a longish name, two in a long one. */
function sameSpelling(a: string, b: string): boolean {
  if (a === b) return true;
  const shorter = Math.min(a.length, b.length);
  const slack = shorter >= 10 ? 2 : shorter >= 6 ? 1 : 0;
  return slack > 0 && consonants(a) === consonants(b) && editDistance(a, b) <= slack;
}

/** Do two names name the same hill, given that they stand on the same spot? */
export function sameName(a: string, b: string): boolean {
  const ka = keyOf(a);
  const kb = keyOf(b);
  if (!ka || !kb) return false;
  const tamil = [...a, ...b].some((c) => blockOf(c) === TAMIL);
  const f = (s: string): string => (tamil ? fold(tamilFold(s)) : s);
  // Exactly: the word for "hill" must not pad a short name into a long one.
  if (f(ka.full) === f(kb.full)) return true;
  if (ka.core === undefined || kb.core === undefined) return false;
  // "Nandi Hills" is "Nandi Betta"; "Nandi Betta" need not be "Nandi Durga".
  const clash =
    ka.native.size > 0 && kb.native.size > 0 && ![...ka.native].some((w) => kb.native.has(w));
  return !clash && sameSpelling(f(ka.core), f(kb.core));
}

/** The separate names in one field: "Skandagiri (Kalavara Durga)", "A; B". What
 *  follows a comma says where the hill is, not what it is called. */
export function splitNames(raw: string): string[] {
  return raw
    .split(/[;/()|]/)
    .map((s) => s.replace(/,.*$/s, "").trim())
    .filter(Boolean);
}
