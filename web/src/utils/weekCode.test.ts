import { describe, expect, test } from "vitest";
import i18n from "../i18n";
import { DEFAULT_WEEK_LETTER, weekCode, weekLetterOf } from "./weekCode";
import { weekLabel } from "./weekLoadText";

const en = i18n.getFixedT("en");
const pl = i18n.getFixedT("pl");

describe("the week letter", () => {
  test("is W in English and T (tydzień) in Polish, from the locale files", () => {
    expect(weekLetterOf(en)).toBe("W");
    expect(weekLetterOf(pl)).toBe("T");
    expect(DEFAULT_WEEK_LETTER).toBe(weekLetterOf(en));
  });
});

describe("weekCode", () => {
  test("the letter, two digits, and the ISO year for a group", () => {
    expect(weekCode("W", 5)).toBe("W05");
    expect(weekCode("T", 5)).toBe("T05");
    expect(weekCode("W", 49, 2026)).toBe("W49 2026");
    expect(weekCode("T", 49, 2026)).toBe("T49 2026");
    expect(weekCode("T", 53)).toBe("T53");
  });
});

describe("weekLabel (the weekly table's first cell)", () => {
  test("the week code and its Monday, in either language", () => {
    expect(weekLabel(en, "2027-02-01")).toBe("W05 · 2027-02-01");
    expect(weekLabel(pl, "2027-02-01")).toBe("T05 · 2027-02-01");
  });
});
