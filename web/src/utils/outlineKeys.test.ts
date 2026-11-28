import { describe, expect, test } from "vitest";
import { newUuid } from "./uuid";
import { parseOutlineEstimate } from "./outlineEstimate";
import { outlineCommandOf } from "./outlineKeys";

const press = (key: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; getModifierState: (name: "AltGraph") => boolean }> = {}) =>
  outlineCommandOf({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });

describe("the keys of the tree", () => {
  test("Enter and F2 edit; Delete deletes; Ctrl or Cmd with Enter adds below, with Shift a sub-item", () => {
    expect(press("Enter")).toEqual({ kind: "edit" });
    expect(press("F2")).toEqual({ kind: "edit" });
    expect(press("Delete")).toEqual({ kind: "delete" });
    expect(press("Enter", { ctrlKey: true })).toEqual({ kind: "addBelow" });
    expect(press("Enter", { metaKey: true })).toEqual({ kind: "addBelow" });
    expect(press("Enter", { ctrlKey: true, shiftKey: true })).toEqual({ kind: "addChild" });
  });

  test("Alt+Shift with the arrows indents, outdents and moves; Alt alone or Shift alone does nothing", () => {
    expect(press("ArrowRight", { altKey: true, shiftKey: true })).toEqual({ kind: "indent" });
    expect(press("ArrowLeft", { altKey: true, shiftKey: true })).toEqual({ kind: "outdent" });
    expect(press("ArrowUp", { altKey: true, shiftKey: true })).toEqual({ kind: "up" });
    expect(press("ArrowDown", { altKey: true, shiftKey: true })).toEqual({ kind: "down" });
    expect(press("ArrowDown", { altKey: true })).toBeNull();
    expect(press("ArrowDown", { shiftKey: true })).toBeNull();
  });

  test("a layout's own letters (Option on a Mac, AltGr elsewhere) are typing; Alt+Shift+arrows still move", () => {
    expect(press("ą", { altKey: true })).toEqual({ kind: "type", text: "ą" });
    expect(press("Ś", { altKey: true, shiftKey: true })).toEqual({ kind: "type", text: "Ś" });
    const altGr = { ctrlKey: true, altKey: true, getModifierState: (name: string) => name === "AltGraph" };
    expect(press("ę", altGr)).toEqual({ kind: "type", text: "ę" });
    expect(press("Ł", { ...altGr, shiftKey: true })).toEqual({ kind: "type", text: "Ł" });
    expect(press("ArrowDown", { altKey: true, shiftKey: true })).toEqual({ kind: "down" });
    expect(press("m", { altKey: true })).toBeNull();
  });

  test("K, W and O are the Polish initials of the priorities", () => {
    expect(press("k")).toEqual({ kind: "priority", value: "MUST", text: "k" });
    expect(press("W")).toEqual({ kind: "priority", value: "SHOULD", text: "W" });
    expect(press("o")).toEqual({ kind: "priority", value: "COULD", text: "o" });
  });

  test("Ctrl+Z undoes, Ctrl+Shift+Z and Ctrl+Y redo; other Ctrl keys are the browser's", () => {
    expect(press("z", { ctrlKey: true })).toEqual({ kind: "undo" });
    expect(press("Z", { ctrlKey: true, shiftKey: true })).toEqual({ kind: "redo" });
    expect(press("y", { ctrlKey: true })).toEqual({ kind: "redo" });
    expect(press("c", { ctrlKey: true })).toBeNull();
  });

  test("a printable character is typing, M S C and - are priorities too (the cell decides), arrows and Tab are nobody's", () => {
    expect(press("x")).toEqual({ kind: "type", text: "x" });
    expect(press("7")).toEqual({ kind: "type", text: "7" });
    expect(press("m")).toEqual({ kind: "priority", value: "MUST", text: "m" });
    expect(press("S")).toEqual({ kind: "priority", value: "SHOULD", text: "S" });
    expect(press("-")).toEqual({ kind: "priority", value: null, text: "-" });
    expect(press(" ")).toBeNull();
    expect(press("ArrowDown")).toBeNull();
    expect(press("Tab")).toBeNull();
  });
});

describe("an estimate as typed", () => {
  test("empty clears, a comma is a point, two decimals and under a million are fine, anything else is no estimate", () => {
    expect(parseOutlineEstimate("")).toBeNull();
    expect(parseOutlineEstimate("  ")).toBeNull();
    expect(parseOutlineEstimate("2,5")).toBe(2.5);
    expect(parseOutlineEstimate("0")).toBe(0);
    expect(parseOutlineEstimate("999999.99")).toBeCloseTo(999999.99, 6);
    for (const bad of ["1000000", "1.234", "abc", "-1", "1e3", ".5", "1."]) expect(parseOutlineEstimate(bad)).toBeUndefined();
  });
});

describe("a key for a node", () => {
  test("is a lower-case version-4 UUID, with randomUUID or without it (a plain-http page has none)", () => {
    const shape = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(newUuid()).toMatch(shape);
    const original = crypto.randomUUID;
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      const keys = new Set(Array.from({ length: 20 }, () => newUuid()));
      expect(keys.size).toBe(20);
      for (const key of keys) expect(key).toMatch(shape);
    } finally {
      Object.defineProperty(crypto, "randomUUID", { value: original, configurable: true });
    }
  });
});
