import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act } from "@testing-library/react";
import Timeline from "./Timeline";
import TimelineDndContext from "./TimelineDndContext";
import type { TimelineBarData, TimelineColumn, TimelineRowData, TimelineStripData } from "../utils/timelineModel";
import { useTimelineTextScale } from "../hooks/useTimelineTextScale";
import { makeScale, toEpochDay } from "../utils/timelineScale";
import { renderWithProviders, screen, within } from "../test/render";

// The rows follow the viewer's text size (`.claude/docs/timeline-text.md` "Rows and the text size", WCAG 1.4.4): at a 200 % root font size every body row is 72 px, the
// ONE number the rows' CSS variable, the body's height, the virtualiser's tops and the overlay's geometry share. happy-dom lays nothing out, so the root font size is set on the
// document and the CSS (which reads `--timeline-row`) is pinned by the variable.
const COLUMNS: TimelineColumn[] = [{ id: "name", header: "Name", width: 200 }];
const bar = (id: number): TimelineBarData => ({ id, start: "2026-09-16", end: "2026-09-18", label: `B${id}`, describe: `B${id}`, editable: false });
const rows = (count: number): TimelineRowData[] => Array.from({ length: count }, (_, i) => ({ id: i + 1, cells: [`Row ${i + 1}`], bars: [bar(i + 1)] }));
const RANGE = { from: toEpochDay("2026-09-14"), to: toEpochDay("2026-10-11") };

const STRIP: TimelineStripData = { label: "Weekly load", render: () => null };

// A page: it reads the text size ONCE and the scale carries it into the Timeline (`makeScale(…, textScale)`, as the pages do).
function Page({ count = 3, virtualizeFrom, strip }: { count?: number; virtualizeFrom?: number; strip?: TimelineStripData }) {
  const scale = makeScale("week", RANGE, useTimelineTextScale());
  return (
    <TimelineDndContext scale={scale} onSchedule={vi.fn(() => true)}>
      <Timeline
        label="Timeline"
        scale={scale}
        onZoomChange={vi.fn()}
        today="2026-09-23"
        columns={COLUMNS}
        rows={rows(count)}
        virtualizeFrom={virtualizeFrom}
        strip={strip}
        overlay={(geometry) => <text data-testid="geo">{`${geometry.rowHeight},${geometry.rowTop(2)},${geometry.barRect(0, 1)?.y}`}</text>}
      />
    </TimelineDndContext>
  );
}

const grid = () => screen.getByRole("grid", { name: "Timeline" });
const body = () => grid().querySelector<HTMLElement>('[role="rowgroup"]:last-of-type') as HTMLElement;

beforeEach(() => document.documentElement.style.removeProperty("font-size"));
afterEach(() => {
  document.documentElement.style.removeProperty("font-size");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Only the probe's observer (the element one rem wide) is kept: dnd-kit's own observers take real entries. */
function stubProbeObserver(): (() => void)[] {
  const probes: (() => void)[] = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      readonly callback: () => void;
      constructor(callback: () => void) {
        this.callback = callback;
      }
      observe(element: HTMLElement) {
        if (element.style.width === "1rem") probes.push(this.callback);
      }
      disconnect() {}
      unobserve() {}
    },
  );
  return probes;
}

describe("the Timeline's rows follow the text size", () => {
  test("the default text size keeps the 36 px row", () => {
    renderWithProviders(<Page />);
    expect(grid().style.getPropertyValue("--timeline-row")).toBe("36px");
    expect(body().style.height).toBe("108px");
  });

  test("a 200 % text size doubles the row: the variable, the body's height and the overlay's geometry agree", () => {
    document.documentElement.style.fontSize = "32px";
    renderWithProviders(<Page />);
    expect(grid().style.getPropertyValue("--timeline-row")).toBe("72px");
    expect(body().style.height).toBe("216px");
    // the row height, the third row's top and the first bar's top (centred in the row: (72 - 24) / 2)
    expect(screen.getByTestId("geo")).toHaveTextContent("72,144,24");
  });

  test("a smaller text size never shrinks the row below the default", () => {
    document.documentElement.style.fontSize = "12px";
    renderWithProviders(<Page />);
    expect(grid().style.getPropertyValue("--timeline-row")).toBe("36px");
  });

  test("the virtual path positions its rows by the taller row", () => {
    document.documentElement.style.fontSize = "32px";
    for (const [name, value] of [["clientWidth", 900], ["clientHeight", 400]] as const) {
      vi.spyOn(HTMLElement.prototype, name, "get").mockReturnValue(value);
    }
    renderWithProviders(<Page count={30} virtualizeFrom={5} />);
    const third = screen.getByRole("rowheader", { name: "Row 3" }).closest<HTMLElement>('[role="row"]') as HTMLElement;
    expect(third.style.top).toBe("144px");
    expect(body().style.height).toBe(`${30 * 72}px`);
    // 400 px of viewport (less the header) holds five 72 px rows, not eleven 36 px ones
    expect(within(grid()).getAllByRole("rowheader").length).toBeLessThan(20);
  });

  test("a change of the text size while the page is open resizes the rows", () => {
    const probes = stubProbeObserver();
    renderWithProviders(<Page />);
    expect(grid().style.getPropertyValue("--timeline-row")).toBe("36px");
    document.documentElement.style.fontSize = "24px";
    act(() => probes.forEach((callback) => callback()));
    expect(grid().style.getPropertyValue("--timeline-row")).toBe("56px");
  });

  test("the virtual path re-measures on a live change: the mounted window follows the taller rows (the virtualiser's cache holds the old size)", () => {
    for (const [name, value] of [["clientWidth", 900], ["clientHeight", 400]] as const) {
      vi.spyOn(HTMLElement.prototype, name, "get").mockReturnValue(value);
    }
    const probes = stubProbeObserver();
    renderWithProviders(<Page count={60} virtualizeFrom={5} />);
    const mounted = () => within(grid()).getAllByRole("rowheader").length;
    const before = mounted();
    document.documentElement.style.fontSize = "32px";
    act(() => probes.forEach((callback) => callback()));
    expect(grid().style.getPropertyValue("--timeline-row")).toBe("72px");
    // fewer rows fill the same viewport, and the rows sit at the new tops
    expect(mounted()).toBeLessThan(before);
    const third = screen.getByRole("rowheader", { name: "Row 3" }).closest<HTMLElement>('[role="row"]') as HTMLElement;
    expect(third.style.top).toBe("144px");
  });
});

describe("the header rows and the load strip follow the text size", () => {
  const head = () => grid().querySelector<HTMLElement>('[role="rowgroup"]') as HTMLElement;
  const vars = () => ["--timeline-head", "--timeline-head-row", "--timeline-strip"].map((name) => grid().style.getPropertyValue(name));
  // the group row's track and the cell row's track carry the row's height; the strip's track its own
  const trackHeights = () => [...head().querySelectorAll<HTMLElement>(":scope > div > div:last-child")].map((track) => track.style.height);

  test("the default text size keeps every height: 28 px header rows, a 36 px strip, 56 px of header (92 px with the strip)", () => {
    renderWithProviders(<Page />);
    expect(vars()).toEqual(["56px", "28px", "36px"]);
    expect(trackHeights()).toEqual(["28px", "28px"]);
  });

  test("with the strip the header is 92 px at the default size and its third track 36 px", () => {
    renderWithProviders(<Page strip={STRIP} />);
    expect(vars()).toEqual(["92px", "28px", "36px"]);
    expect(trackHeights()).toEqual(["28px", "28px", "36px"]);
  });

  test("a 200 % text size doubles the header rows and the strip; the header height is their sum", () => {
    document.documentElement.style.fontSize = "32px";
    renderWithProviders(<Page strip={STRIP} />);
    expect(vars()).toEqual(["184px", "56px", "72px"]);
    expect(trackHeights()).toEqual(["56px", "56px", "72px"]);
  });

  test("a smaller text size never shrinks them below the default", () => {
    document.documentElement.style.fontSize = "12px";
    renderWithProviders(<Page strip={STRIP} />);
    expect(vars()).toEqual(["92px", "28px", "36px"]);
  });

  const dayWidths = () => [...head().querySelectorAll<HTMLElement>("[data-timeline-header-cell]")].filter((cell) => /^\d{1,2}$/.test(cell.textContent ?? "")).map((cell) => cell.style.width);

  test("the day column grows with the text: 28 px days at the default size, 40 px at 200 %, the grid as wide as its days", () => {
    renderWithProviders(<Page />);
    expect(new Set(dayWidths())).toEqual(new Set(["28px"]));
    expect(grid().style.width).toBe(`${200 + 28 * 28}px`);
  });

  test("a 200 % text size makes the week zoom's day cells 40 px, so a two-digit day is not cut; a live change of the text size does the same", () => {
    const probes = stubProbeObserver();
    document.documentElement.style.fontSize = "32px";
    renderWithProviders(<Page />);
    expect(new Set(dayWidths())).toEqual(new Set(["40px"]));
    expect(grid().style.width).toBe(`${200 + 28 * 40}px`);
    document.documentElement.style.fontSize = "16px";
    act(() => probes.forEach((callback) => callback()));
    expect(new Set(dayWidths())).toEqual(new Set(["28px"]));
  });

  test("a change of the text size while the page is open resizes the header too", () => {
    const probes = stubProbeObserver();
    renderWithProviders(<Page strip={STRIP} />);
    expect(vars()).toEqual(["92px", "28px", "36px"]);
    document.documentElement.style.fontSize = "24px";
    act(() => probes.forEach((callback) => callback()));
    expect(vars()).toEqual(["144px", "44px", "56px"]);
  });
});

describe("the stylesheet reads those heights, and the rest of the header's text in sizes that grow", () => {
  // A CSS module imported with `?raw` is a class-name proxy, so the stylesheet is read from disk (vitest runs from web/).
  const css = readFileSync(resolve(process.cwd(), "src/theme.module.css"), "utf8");
  const block = (selector: string) => new RegExp(`${selector.replace(".", "\\.")} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";

  test("the header rows, the strip row and a header cell's line take the grid's variables, 28 / 36 px without them", () => {
    expect(block(".timelineHeadRow")).toContain("height: var(--timeline-head-row, 28px)");
    expect(block(".timelineStripRow")).toContain("height: var(--timeline-strip, 36px)");
    expect(block(".timelineHeadCell")).toContain("line-height: var(--timeline-head-row, 28px)");
  });

  test("the Today pill is 1 rem tall, centred in the group row (6 px above and below at the default size); the strip's figure line is 0.875 rem (14 px)", () => {
    expect(block(".timelineTodayTag")).toContain("line-height: 1rem");
    expect(block(".timelineTodayTag")).toContain("top: calc((var(--timeline-head-row, 28px) - 1rem) / 2)");
    expect(block(".timelineStripText")).toContain("line-height: 0.875rem");
  });

  test("the strip's WIP chip is in rem too: 10 px text on a 12 px line, 14 px wide at the default text size", () => {
    const chip = block(".timelineStripWip");
    expect(chip).toContain("font-size: 0.625rem");
    expect(chip).toContain("line-height: 0.75rem");
    expect(chip).toContain("min-width: 0.875rem");
  });

  test("a group label can stick: the group cell and its track clip (no scroll container), the label is a sticky box", () => {
    expect(block(".timelineHeadGroup")).toContain("overflow: clip");
    expect(block(".timelineGroupTrack")).toContain("overflow: clip");
    expect(block(".timelineHeadLabel")).toContain("position: sticky");
    expect(block(".timelineHeadLabel")).toContain("display: inline-block");
  });

  test("the row ghost sits outside the grid, so its size is in rem: 220 x 28 px and -4 px at the default text size", () => {
    const ghost = block(".timelineRowGhost");
    expect(ghost).toContain("width: 13.75rem");
    expect(ghost).toContain("height: 1.75rem");
    expect(ghost).toContain("margin-top: -0.25rem");
  });
});
