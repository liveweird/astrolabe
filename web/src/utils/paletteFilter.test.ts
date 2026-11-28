import type { SpotlightActionData, SpotlightActionGroupData } from "@mantine/spotlight";
import { describe, expect, test } from "vitest";
import { filterPaletteActions } from "./paletteFilter";

const group = (...actions: SpotlightActionData[]): SpotlightActionGroupData => ({ group: "Pages", actions });
const page = (label: string, keywords?: string[]): SpotlightActionData => ({ id: label, label, keywords });
const labels = (result: ReturnType<typeof filterPaletteActions>) => (result[0] as SpotlightActionGroupData).actions.map((a) => a.label);

describe("filterPaletteActions", () => {
  const pages = group(page("Roadmap", ["cross-team", "programs"]), page("Projects"), page("Teams", ["load"]), page("Team load"), page("Zespoły"));

  test("a name match is listed before a keyword match, however the nav orders them", () => {
    expect(labels(filterPaletteActions("team", [pages]))).toEqual(["Teams", "Team load", "Roadmap"]);
  });

  test("a name that starts with the query comes before one that only contains it", () => {
    expect(labels(filterPaletteActions("load", [group(page("Overload report"), page("Team load"), page("Load"))]))).toEqual(["Load", "Overload report", "Team load"]);
  });

  test("equal ranks keep the nav order", () => {
    expect(labels(filterPaletteActions("o", [group(page("Overview"), page("Offers"), page("Home"))]))).toEqual(["Overview", "Offers", "Home"]);
  });

  test("a keyword alone still finds its page, accents and case folded", () => {
    expect(labels(filterPaletteActions("PROGRAMS", [pages]))).toEqual(["Roadmap"]);
    expect(labels(filterPaletteActions("zespoly", [pages]))).toEqual(["Zespoły"]);
  });

  test("a group with no match is dropped, a bare action passes through", () => {
    expect(filterPaletteActions("nothing-here", [pages])).toEqual([]);
    const lone: SpotlightActionData = { id: "x", label: "x" };
    expect(filterPaletteActions("zzz", [lone])).toEqual([lone]);
  });
});
