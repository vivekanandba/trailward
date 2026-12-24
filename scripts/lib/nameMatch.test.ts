import { describe, it, expect } from "vitest";
import { isComparable, nameTextError, romanise, sameName, splitNames, tidyName } from "./nameMatch";

describe("nameTextError (spec 47 §A)", () => {
  it("accepts plain names in one script", () => {
    for (const n of [
      "Bilikal Betta",
      "Sāvandurga",
      "St. Mary's Hill",
      "ಸಾವನದುರ್ಗ",
      "सावनदुर्ग",
      "Hill 2",
    ]) {
      expect(nameTextError(n), n).toBeUndefined();
    }
  });

  it("refuses lengths and placeholders", () => {
    expect(nameTextError("Xy")).toMatch(/3–60/);
    expect(nameTextError("x".repeat(61))).toMatch(/3–60/);
    expect(nameTextError("Unnamed thing")).toMatch(/Unnamed/);
    expect(nameTextError("A 12345")).toMatch(/three letters/);
  });

  it("refuses look-alike letters, markup, mentions, links and hidden characters", () => {
    for (const n of [
      "Bilikаl Betta", // Cyrillic a
      "Betta ಬೆಟ್ಟ",
      "ಬೆಟ್ಟ बेट्ट",
      "**Betta**",
      "<b>Betta</b>",
      "[Betta](x)",
      "@someone",
      "Betta #1",
      "https://evil.example",
      "Betta‮attab",
      "Bet​ta Hill",
      "Høyde", // no plain Latin letter underneath
    ]) {
      expect(nameTextError(n), JSON.stringify(n)).toMatch(/one script/);
    }
    expect(nameTextError("evil.example")).toMatch(/full stop/);
  });
});

describe("tidyName / splitNames", () => {
  it("settles quotes, dashes, spaces and compatibility forms", () => {
    expect(tidyName("  Mary’s  Hill–Top ")).toBe("Mary's Hill-Top");
    expect(tidyName("Ｂetta")).toBe("Betta");
    expect(tidyName("`Betta`")).toBe("'Betta'"); // so no name can close a code span
  });

  it("separates the names in one field and drops the place after a comma", () => {
    expect(splitNames("Skandagiri (Kalavara Durga)")).toEqual(["Skandagiri", "Kalavara Durga"]);
    expect(splitNames("A Hill; B Hill / C Hill")).toEqual(["A Hill", "B Hill", "C Hill"]);
    expect(splitNames("Nandi Hills, Karnataka")).toEqual(["Nandi Hills"]);
  });
});

describe("romanise", () => {
  it("reads names as their sources spell them", () => {
    // Labels of Q2723663 and OSM nodes, captured 2026-12-24.
    expect(romanise("ಸಾವನದುರ್ಗ")).toBe("savanadurga");
    expect(romanise("सावनदुर्ग")).toBe("savanadurga");
    expect(romanise("ಬಿಳಿಗುಡ್ಡ")).toBe("biligudda");
    expect(romanise("ಕರಿಗುಡ್ಡ")).toBe("karigudda");
  });

  it("knows independent vowels, nasals, digits and the letters one script alone has", () => {
    expect(romanise("ಆನೆ")).toBe("ane");
    expect(romanise("कंठ")).toBe("kantha");
    expect(romanise("ਪੰਜ")).toBe("panja");
    expect(romanise("मठ २")).toBe("matha 2");
    expect(romanise("ৰাম")).toBe("rama");
    expect(romanise("മലയിൽ")).toBe("malayil");
    expect(romanise("क़िला")).toBe("kila");
    expect(romanise("क‍ष")).toBe("kasha");
  });

  it("says so when it can't read a character", () => {
    expect(romanise("पर्वत山")).toBeUndefined();
    expect(romanise("ॐ")).toBeUndefined();
  });
});

describe("sameName (spec 47 §B)", () => {
  it.each([
    ["Savandurga", "Savanadurga"],
    ["Sāvandurga", "ಸಾವನದುರ್ಗ"],
    ["Savandurga", "सावनदुर्ग"],
    ["Bilikal Betta", "Bilikal"],
    ["Bilikal Betta", "Bilikallu Betta"],
    ["Bili Gudda", "Biligudda"],
    ["Nandi Hills", "Nandi Betta"],
    ["Shivagange", "Sivagange"],
    ["Mount Abu", "Abu Mountain"],
    ["Thiruvannamalai", "திருவண்ணாமலை"],
    ["Huthri Durga", "Hutridurga"],
  ])("%s is %s", (a, b) => {
    expect(sameName(a, b)).toBe(true);
    expect(sameName(b, a)).toBe(true);
  });

  it.each([
    ["Biligudda", "Karigudda"], // two knobs of one hill, 200 m apart
    ["Bilikal Betta", "Bilikere Betta"],
    ["Bilikal Betta", "Bilikar Betta"], // one consonant is a different name
    ["Nandi Betta", "Nandi Durga"], // both are hills in their own right
    ["Hill", "Hill Fort"], // nothing but the word for hill
    ["Dodda Betta", "Chikka Betta"],
    ["Rama Betta", "Bhima Betta"],
    ["Kari Betta", "Kara Betta"], // too short for a letter to be spelling
    ["Kalavara Betta", "Kalavara Kere Betta"],
    ["Savandurga", "山"],
    ["", "Savandurga"],
  ])("%s is not %s", (a, b) => {
    expect(sameName(a, b)).toBe(false);
    expect(sameName(b, a)).toBe(false);
  });

  it("does not take one Tamil letter for another", () => {
    expect(sameName("Kolli", "மருதமலை")).toBe(false);
  });
});

describe("isComparable", () => {
  it("is false for a name that says nothing, or that can't be read", () => {
    expect(isComparable("Savandurga")).toBe(true);
    expect(isComparable("Dodda Betta")).toBe(true);
    expect(isComparable("Hill")).toBe(false);
    expect(isComparable("Peak 1410")).toBe(false);
    expect(isComparable("پہاڑ")).toBe(false);
  });
});
