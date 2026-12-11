import { StrictMode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useTimelineTextScale } from "./useTimelineTextScale";

// The hook puts its own hidden 1 rem probe in the document; the suite runs with `isolate: false`, so a probe left behind would leak into every later file.
const probes = () => [...document.body.querySelectorAll<HTMLElement>("span")].filter((element) => element.style.width === "1rem");

afterEach(() => {
  document.documentElement.style.removeProperty("font-size");
  vi.unstubAllGlobals();
});

describe("useTimelineTextScale", () => {
  test("reads the root font size as a scale, never below 1", () => {
    expect(renderHook(() => useTimelineTextScale()).result.current).toBe(1);
    document.documentElement.style.fontSize = "32px";
    expect(renderHook(() => useTimelineTextScale()).result.current).toBe(2);
    document.documentElement.style.fontSize = "12px";
    expect(renderHook(() => useTimelineTextScale()).result.current).toBe(1);
  });

  test("mounting adds one hidden probe and unmounting removes it: nothing is left in the body", () => {
    const before = probes().length;
    const first = renderHook(() => useTimelineTextScale());
    const second = renderHook(() => useTimelineTextScale());
    expect(probes()).toHaveLength(before + 2);
    expect(probes().every((probe) => probe.getAttribute("aria-hidden") === "true")).toBe(true);
    first.unmount();
    second.unmount();
    expect(probes()).toHaveLength(before);
  });

  test("a strict-mode double mount (effect, cleanup, effect) still leaves exactly one probe, and none after unmount", () => {
    const before = probes().length;
    const { unmount } = renderHook(() => useTimelineTextScale(), { wrapper: StrictMode });
    expect(probes()).toHaveLength(before + 1);
    unmount();
    expect(probes()).toHaveLength(before);
  });

  test("the observer is disconnected with the probe", () => {
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect = disconnect;
      },
    );
    renderHook(() => useTimelineTextScale()).unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
