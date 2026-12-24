import { describe, it, expect } from "vitest";
import { hasEmail, withoutEmail } from "./credit";

describe("photo credits carry no email address (spec 31)", () => {
  it("removes the address and keeps the author, the licence and the file page", () => {
    const page = "Wikimedia Commons https://commons.wikimedia.org/wiki/File:Hill.jpg";
    const cases = [
      [
        `Asha Rao (asha.rao@example.org), CC BY-SA 4.0 — ${page}`,
        `Asha Rao, CC BY-SA 4.0 — ${page}`,
      ],
      [`Asha Rao <a+b@mail.example.co.in>, CC0 — ${page}`, `Asha Rao, CC0 — ${page}`],
      [
        `By Asha Rao. Send me an email a_r@example.org or write on my talk page., CC0 — ${page}`,
        `By Asha Rao. Send me an email or write on my talk page., CC0 — ${page}`,
      ],
      ["Asha Rao mailto:asha@example.org", "Asha Rao"],
    ];
    for (const [credit, clean] of cases) {
      expect(hasEmail(credit)).toBe(true);
      expect(withoutEmail(credit)).toBe(clean);
      expect(hasEmail(clean)).toBe(false);
    }
  });

  it("leaves a link alone, even one with an @ in the file name, and any other credit", () => {
    for (const credit of [
      "Asha Rao, CC0 — Wikimedia Commons https://commons.wikimedia.org/wiki/File:Fort@sunset.jpg",
      "@asha_rao, CC BY 4.0 — Wikimedia Commons",
      "Asha  Rao (Pune), CC BY 4.0",
    ]) {
      expect(hasEmail(credit)).toBe(false);
      expect(withoutEmail(credit)).toBe(credit);
    }
  });
});
