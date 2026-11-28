import { describe, expect, test } from "vitest";
import { formatMd, formatMdExact, manDaysExactText, manDaysOfServerText, manDaysText, trimDecimals } from "./formatNumber";
import i18n from "../i18n";

const t = i18n.getFixedT("en");
const pl = i18n.getFixedT("pl");

describe("formatMd", () => {
  test.each([
    [14, "14"],
    [8.5, "8.5"],
    [0.8, "0.8"],
    [0, "0"],
    [12.25, "12.25"],
    [4.8, "4.8"],
    [1.004, "1"],
  ])("%s reads %s", (value, text) => {
    expect(formatMd(value)).toBe(text);
  });
});

describe("formatMdExact", () => {
  test.each([
    [4.8, "4.80"],
    [14, "14.00"],
    [0.5, "0.50"],
  ])("%s reads %s (the Flow comparison keeps its two decimals)", (value, text) => {
    expect(formatMdExact(value)).toBe(text);
  });
});

describe("trimDecimals", () => {
  test("rounds to the digits and drops trailing zeros", () => {
    expect(trimDecimals(512, 1)).toBe("512");
    expect(trimDecimals(66.666, 1)).toBe("66.7");
    expect(trimDecimals(34.5, 2)).toBe("34.5");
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
    [1.5, "1.5 osobodnia"],
    [0.8, "0.8 osobodnia"],
  ])("Polish %s reads %s", (value, text) => {
    expect(manDaysText(pl, value)).toBe(text);
  });

  test("a figure with a visible fraction takes the 'other' form, even a whole one ('1.00')", () => {
    expect(manDaysExactText(t, 1)).toBe("1.00 man-days");
    expect(manDaysExactText(pl, 5)).toBe("5.00 osobodnia");
  });

  test("a figure that is already text is shown as it came, its form picked by its value", () => {
    expect(manDaysOfServerText(t, "1")).toBe("1 man-day");
    expect(manDaysOfServerText(t, "12.5")).toBe("12.5 man-days");
    expect(manDaysOfServerText(t, "?")).toBe("? man-days");
  });
});
