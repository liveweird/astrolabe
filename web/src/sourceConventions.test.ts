/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Two source guards of the 2.2.0 checkup, in the style of `entityLinkGuard.test.ts`:
 *  - number formatting has ONE home, `utils/formatNumber.ts` (Q1): no other file calls `.toFixed(` (man-days are trimmed everywhere, the Flow comparison keeps its two
 *    decimals through `formatMdExact`, the telemetry figures through `trimDecimals`), and since 2.7.0 (the Polish decimal comma) none uses a locale number API
 *    (`toLocaleString`, `Intl.NumberFormat`, `toPrecision`, `toExponential`) nor writes a man-day figure into a template or `String(...)` raw (`${estimateMd}`: use `formatMd(t, ...)`);
 *  - the module-level `let`s are the audited eight (the suite runs with `isolate: false`, so a store a test leaves set must have a reset: below, where each is);
 *  - a red inline failure alert is `components/FormErrorAlert.tsx` (or `ErrorAlert`, which wraps it): no file writes `<Alert color="red"` itself.
 */
const SRC_ROOT = dirname(fileURLToPath(import.meta.url));

const TO_FIXED = /\.toFixed\(/g;
/** A number rendered by the engine's locale or in another notation: the language's separator is `formatNumber.ts`' job alone. */
const LOCALE_NUMBER = /\.toLocaleString\(|Intl\.NumberFormat|\.toPrecision\(|\.toExponential\(/g;
/** A man-day figure (a name ending in `Md`) put into a template or `String(...)` as it is: it prints "7.5" in Polish too. */
const RAW_MD = /\$\{\s*[\w.?]*Md\s*\}|String\(\s*[\w.?]*Md\s*\)/g;
const ALERT_OPEN = /<Alert\s/g;
/** The literal colour red in a tag's attributes; a colour chosen by an expression is not matched. */
const RED_COLOUR = /\bcolor=(?:"red"|\{"red"\})/;

/** The opening tag that starts at `from` (`<Alert ...`), up to its real closing `>`: a `>` inside a `{...}` expression (`icon={<IconX />}`, `=>`) or a string does not end it. */
function openingTag(text: string, from: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = from; i < text.length; i++) {
    const char = text[i];
    if (quote !== null) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'" || (char === "`" && depth > 0)) quote = char;
    else if (char === "{") depth++;
    else if (char === "}") depth--;
    else if (char === ">" && depth === 0) return text.slice(from, i + 1);
  }
  return text.slice(from);
}

/** The `file:line` of every `<Alert` whose opening tag sets the colour red. */
function redAlerts(text: string, file: string): string[] {
  return [...text.matchAll(ALERT_OPEN)].filter((match) => RED_COLOUR.test(openingTag(text, match.index))).map((match) => `${file}:${text.slice(0, match.index).split("\n").length}`);
}

/** Module-level `let` (a mutable store) at the start of a line. */
const MODULE_LET = /^(?:export )?let (\w+)/gm;

/**
 * Every module-level `let` of the app and what resets it between tests. `vi.resetModules()` in `test/setup.ts` already gives every FILE a fresh copy; this is about
 * the tests of one file. A new one fails here until its reset is decided and written down.
 */
const AUDITED_LETS: Readonly<Record<string, string>> = {
  "auth.tsx pendingSignedOutReason": "`consumeSignedOut()` in the afterEach of every test file that signs out or reads the notice (auth, App, Login, ChangePassword, UserMenu, api/http, api/revalidate)",
  "utils/printing.ts printing": "`usePrintLifecycle`'s own cleanup on unmount, and `setPrinting(false)` in test/setup.ts",
  "utils/flowForm.ts zoneList": "none needed: the engine's own list of zones, read once and the same in every test (the one test that removes the engine call resets the modules)",
  "utils/menuOpener.ts remembered": "`takeMenuTrigger()` in test/setup.ts (and in the menu tests' own afterEach)",
  "utils/menuOpener.ts expiry": "`takeMenuTrigger()` clears the timer, in test/setup.ts",
  "api/revalidate.ts keptCharacters": "`forgetRevalidated()` in the afterEach of the tests that answer an ETag",
  "api/session.ts sessionGeneration": "none needed: a counter only ever compared with a value captured earlier",
  "api/http.ts refreshInflight": "none needed: a flight removes itself when it settles, and every test settles its refresh",
};

const FORMAT_HOME = "utils/formatNumber.ts";
const ALERT_HOME = "components/FormErrorAlert.tsx";

function sources(pattern: RegExp): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && pattern.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) found.push(relative(SRC_ROOT, full).split(sep).join("/"));
    }
  };
  walk(SRC_ROOT);
  return found;
}

const textOf = (file: string): string => readFileSync(join(SRC_ROOT, file), "utf8");

/** The `file:line` of every match of `pattern` in `text`. */
function lines(text: string, file: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map((match) => `${file}:${text.slice(0, match.index).split("\n").length}`);
}

describe("source conventions", () => {
  it("the number pattern matches a call and leaves other words alone (a positive control)", () => {
    expect(lines("const a = value.toFixed(2);", "x.ts", TO_FIXED)).toHaveLength(1);
    expect(lines("const a = Number(value.toFixed(2));", "x.ts", TO_FIXED)).toHaveLength(1);
    expect(lines("const a = toFixedWidth(2);", "x.ts", TO_FIXED)).toEqual([]);
  });

  it("the locale-number and raw man-day patterns match their targets and leave formatted figures alone (a positive control)", () => {
    expect(lines("const a = value.toLocaleString();", "x.ts", LOCALE_NUMBER)).toHaveLength(1);
    expect(lines("new Intl.NumberFormat('pl')", "x.ts", LOCALE_NUMBER)).toHaveLength(1);
    expect(lines("value.toPrecision(3)", "x.ts", LOCALE_NUMBER)).toHaveLength(1);
    expect(lines("new Intl.DateTimeFormat('sv-SE')", "x.ts", LOCALE_NUMBER)).toEqual([]);
    expect(lines("name.toLocaleUpperCase(language)", "x.ts", LOCALE_NUMBER)).toEqual([]);
    expect(lines("const a = `${milestone.estimateMd} MD`;", "x.ts", RAW_MD)).toHaveLength(1);
    expect(lines("const a = String(row.totalMd);", "x.ts", RAW_MD)).toHaveLength(1);
    expect(lines("const a = `${formatMd(t, row.totalMd)} MD`;", "x.ts", RAW_MD)).toEqual([]);
    expect(lines("const { planMd, flowMd } = detail;", "x.ts", RAW_MD)).toEqual([]);
  });

  it("the alert pattern matches a red alert, wrapped or not, and leaves the other colours alone (a positive control)", () => {
    expect(redAlerts('<Alert color="red" variant="light">', "x.tsx")).toHaveLength(1);
    expect(redAlerts('<Alert color={"red"} variant="light">', "x.tsx")).toHaveLength(1);
    expect(redAlerts('<Alert\n  variant="light"\n  color="red"\n>', "x.tsx")).toHaveLength(1);
    // A `>` inside an attribute's expression does not end the tag.
    expect(redAlerts('<Alert icon={<IconX />} color="red">', "x.tsx")).toHaveLength(1);
    expect(redAlerts('<Alert onClose={() => close()} variant="light" color="red">', "x.tsx")).toHaveLength(1);
    expect(redAlerts('<Alert color="orange" variant="light">', "x.tsx")).toEqual([]);
    expect(redAlerts('<Alert color={failed ? "red" : "gray"} role="note">', "x.tsx")).toEqual([]);
    // The red is in the children, not in the tag.
    expect(redAlerts('<Alert icon={<IconX />} color="gray"><Text color="red">x</Text></Alert>', "x.tsx")).toEqual([]);
    expect(redAlerts('<FormErrorAlert title="x">', "x.tsx")).toEqual([]);
  });

  it("the module-level lets are exactly the audited eight, each with its reset", () => {
    const found = sources(/\.tsx?$/).flatMap((file) => [...textOf(file).matchAll(MODULE_LET)].map((match) => `${file} ${match[1]}`));
    expect(found.sort()).toEqual(Object.keys(AUDITED_LETS).sort());
  });

  it("no file formats a number with toFixed outside utils/formatNumber.ts", () => {
    const files = sources(/\.tsx?$/);
    expect(files.length, "expected the web sources").toBeGreaterThan(100);
    const offenders = files.filter((file) => file !== FORMAT_HOME).flatMap((file) => lines(textOf(file), file, TO_FIXED));
    expect(offenders, "use formatMd / formatMdExact / trimDecimals (utils/formatNumber.ts)").toEqual([]);
  });

  it("no file renders a number with the engine's locale, and none puts a man-day figure into a string raw", () => {
    const files = sources(/\.tsx?$/);
    expect(files.length, "expected the web sources").toBeGreaterThan(100);
    const locale = files.filter((file) => file !== FORMAT_HOME).flatMap((file) => lines(textOf(file), file, LOCALE_NUMBER));
    expect(locale, "the decimal separator follows the language through utils/formatNumber.ts, never the engine's locale").toEqual([]);
    const raw = files.filter((file) => file !== FORMAT_HOME).flatMap((file) => lines(textOf(file), file, RAW_MD));
    expect(raw, "use formatMd / manDaysText (utils/formatNumber.ts): a raw figure prints a point in Polish").toEqual([]);
  });

  it("no file writes a red Alert outside components/FormErrorAlert.tsx", () => {
    const files = sources(/\.tsx$/);
    expect(files.length, "expected the web sources").toBeGreaterThan(100);
    const offenders = files.filter((file) => file !== ALERT_HOME).flatMap((file) => redAlerts(textOf(file), file));
    expect(offenders, "use <FormErrorAlert> (a mapped message) or <ErrorAlert> (a failed query)").toEqual([]);
  });
});
