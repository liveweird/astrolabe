import { describe, expect, test } from "vitest";
import { decimalSeparatorOf, formatMd, formatMdExact, localizeFigureText, manDaysExactText, manDaysOfServerText, manDaysText, trimDecimals } from "./formatNumber";
import i18n from "../i18n";

const t = i18n.getFixedT("en");
const pl = i18n.getFixedT("pl");

describe("the decimal separator", () => {
  test("comes from the locale file of the language `t` speaks", () => {
    expect(decimalSeparatorOf(t)).toBe(".");
    expect(decimalSeparatorOf(pl)).toBe(",");
  });

  test("a `t` that answers with its key (a stub) is English: the separator is never garbage", () => {
    expect(decimalSeparatorOf(((key: string) => key) as unknown as typeof t)).toBe(".");
  });

  test("a figure is never grouped: 1234.5 reads 1234,5 in Polish, 512 stays 512", () => {
    expect(trimDecimals(pl, 1234.5, 2)).toBe("1234,5");
    expect(trimDecimals(pl, 512, 2)).toBe("512");
  });

  test("localizeFigureText changes a plain decimal and leaves every other text as sent", () => {
    expect(localizeFigureText(pl, "3.50")).toBe("3,50");
    expect(localizeFigureText(pl, "-0.5")).toBe("-0,5");
    expect(localizeFigureText(pl, "?")).toBe("?");
    expect(localizeFigureText(pl, "1.5.2")).toBe("1.5.2");
    expect(localizeFigureText(pl, "1e3")).toBe("1e3");
    expect(localizeFigureText(t, "3.50")).toBe("3.50");
  });
});

describe("formatMd", () => {
  test.each([
    [14, "14", "14"],
    [8.5, "8.5", "8,5"],
    [0.8, "0.8", "0,8"],
    [0, "0", "0"],
    [12.25, "12.25", "12,25"],
    [4.8, "4.8", "4,8"],
    [1.004, "1", "1"],
    [1234.5, "1234.5", "1234,5"],
  ])("%s reads %s in English and %s in Polish", (value, english, polish) => {
    expect(formatMd(t, value)).toBe(english);
    expect(formatMd(pl, value)).toBe(polish);
  });
});

describe("formatMdExact", () => {
  test.each([
    [4.8, "4.80", "4,80"],
    [14, "14.00", "14,00"],
    [0.5, "0.50", "0,50"],
  ])("%s reads %s in English and %s in Polish (the Flow comparison keeps its two decimals)", (value, english, polish) => {
    expect(formatMdExact(t, value)).toBe(english);
    expect(formatMdExact(pl, value)).toBe(polish);
  });
});

describe("trimDecimals", () => {
  test("rounds to the digits and drops trailing zeros", () => {
    expect(trimDecimals(t, 512, 1)).toBe("512");
    expect(trimDecimals(t, 66.666, 1)).toBe("66.7");
    expect(trimDecimals(t, 34.5, 2)).toBe("34.5");
  });

  test("Polish takes the decimal comma", () => {
    expect(trimDecimals(pl, 512, 1)).toBe("512");
    expect(trimDecimals(pl, 66.666, 1)).toBe("66,7");
    expect(trimDecimals(pl, 34.5, 2)).toBe("34,5");
  });
});

describe("the man-day unit", () => {
  test.each([
    [1, "1 man-day"],
    [0, "0 man-days"],
    [8.5, "8.5 man-days"],
    [14, "14 man-days"],
    [0.8, "0.8 man-days"],
  ])("English %s reads %s", (value, text) => {
    expect(manDaysText(t, value)).toBe(text);
  });

  test.each([
    [1, "1 osobodzień"],
    [2, "2 osobodni"],
    [5, "5 osobodni"],
    [22, "22 osobodni"],
    [0, "0 osobodni"],
    [1.5, "1,5 osobodnia"],
    [4.5, "4,5 osobodnia"],
    [0.8, "0,8 osobodnia"],
  ])("Polish %s reads %s", (value, text) => {
    expect(manDaysText(pl, value)).toBe(text);
  });

  test("a figure with a visible fraction takes the 'other' form, even a whole one ('1.00', '5,00')", () => {
    expect(manDaysExactText(t, 1)).toBe("1.00 man-days");
    expect(manDaysExactText(pl, 5)).toBe("5,00 osobodnia");
  });

  test("a figure that is already text is shown trimmed, its form picked by its value", () => {
    expect(manDaysOfServerText(t, "1")).toBe("1 man-day");
    expect(manDaysOfServerText(t, "12.5")).toBe("12.5 man-days");
    expect(manDaysOfServerText(t, "3.00")).toBe("3 man-days");
    expect(manDaysOfServerText(t, "?")).toBe("? man-days");
  });

  test("a server figure in Polish: the comma, the whole number trimmed, a text that is no number as sent", () => {
    expect(manDaysOfServerText(pl, "3.00")).toBe("3 osobodni");
    expect(manDaysOfServerText(pl, "4.5")).toBe("4,5 osobodnia");
    expect(manDaysOfServerText(pl, "1")).toBe("1 osobodzień");
    expect(manDaysOfServerText(pl, "?")).toBe("? osobodni");
  });
});
