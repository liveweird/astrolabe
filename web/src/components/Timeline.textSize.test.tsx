import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act } from "@testing-library/react";
import Timeline from "./Timeline";
import TimelineDndContext from "./TimelineDndContext";
import type { TimelineBarData, TimelineColumn, TimelineRowData } from "../utils/timelineModel";
import { makeScale, toEpochDay } from "../utils/timelineScale";
import { renderWithProviders, screen, within } from "../test/render";

// The rows follow the viewer's text size (`.claude/docs/timeline-text.md` "Rows and the text size", WCAG 1.4.4): at a 200 % root font size every body row is 72 px, the
// ONE number the rows' CSS variable, the body's height, the virtualiser's tops and the overlay's geometry share. happy-dom lays nothing out, so the root font size is set on the
// document and the CSS (which reads `--timeline-row`) is pinned by the variable.
const COLUMNS: TimelineColumn[] = [{ id: "name", header: "Name", width: 200 }];
const bar = (id: number): TimelineBarData => ({ id, start: "2026-09-16", end: "2026-09-18", label: `B${id}`, describe: `B${id}`, editable: false });
const rows = (count: number): TimelineRowData[] => Array.from({ length: count }, (_, i) => ({ id: i + 1, cells: [`Row ${i + 1}`], bars: [bar(i + 1)] }));
const scale = makeScale("week", { from: toEpochDay("2026-09-14"), to: toEpochDay("2026-10-11") });

function Page({ count = 3, virtualizeFrom }: { count?: number; virtualizeFrom?: number }) {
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
