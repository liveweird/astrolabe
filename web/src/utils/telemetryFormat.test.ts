import { describe, expect, test } from "vitest";
import i18n from "../i18n";
import { formatBytes, formatCount, formatDuration, formatPercent, formatRatio, memoryLevel } from "./telemetryFormat";

const en = i18n.getFixedT("en");
const pl = i18n.getFixedT("pl");

describe("telemetryFormat", () => {
  test("bytes climb B, KB, MB, GB in binary steps and drop trailing zeros", () => {
    expect(formatBytes(en, null)).toBe("—");
    expect(formatBytes(en, 0)).toBe("0 B");
    expect(formatBytes(en, 1023)).toBe("1023 B");
    expect(formatBytes(en, 1536)).toBe("1.5 KB");
    expect(formatBytes(en, 768 * 1024 * 1024)).toBe("768 MB");
    expect(formatBytes(en, 1_610_612_736)).toBe("1.5 GB");
    expect(formatBytes(en, 1_073_741_824 * 12.345)).toBe("12.35 GB");
  });

  test("durations climb ms, s, min, h, d, with a decimal only where it informs", () => {
    expect(formatDuration(en, undefined)).toBe("—");
    expect(formatDuration(en, 4.25)).toBe("4.3 ms");
    expect(formatDuration(en, 480)).toBe("480 ms");
    expect(formatDuration(en, 1500)).toBe("1.5 s");
    expect(formatDuration(en, 90_000)).toBe("1.5 min");
    expect(formatDuration(en, 5_400_000)).toBe("1.5 h");
    expect(formatDuration(en, 3 * 86_400_000)).toBe("3 d");
  });

  test("percentages, ratios and counts", () => {
    expect(formatPercent(en, null)).toBe("—");
    expect(formatPercent(en, 83.34)).toBe("83.3%");
    expect(formatRatio(en, 0.123)).toBe("12.3%");
    expect(formatRatio(en, null)).toBe("—");
    expect(formatCount(null)).toBe("—");
    expect(formatCount(12)).toBe("12");
    expect(formatCount(64_000)).toBe("64 000");
    expect(formatCount(1_234_567.4)).toBe("1 234 567");
    expect(formatCount(-1500)).toBe("-1 500");
  });

  test("Polish figures take the decimal comma, the unit symbols stay", () => {
    expect(formatBytes(pl, 1536)).toBe("1,5 KB");
    expect(formatBytes(pl, 768 * 1024 * 1024)).toBe("768 MB");
    expect(formatDuration(pl, 90_000)).toBe("1,5 min");
    expect(formatPercent(pl, 83.34)).toBe("83,3%");
    expect(formatRatio(pl, 0.123)).toBe("12,3%");
  });

  test("memory levels start at 80 % (high) and 90 % (critical)", () => {
    expect(memoryLevel(null)).toBeNull();
    expect(memoryLevel(79.9)).toBeNull();
    expect(memoryLevel(80)).toBe("high");
    expect(memoryLevel(89.9)).toBe("high");
    expect(memoryLevel(90)).toBe("critical");
    expect(memoryLevel(120)).toBe("critical");
  });
});
