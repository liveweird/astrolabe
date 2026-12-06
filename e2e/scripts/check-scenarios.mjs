// The scenario-parity gate (2026-08 review round): every spec has its scenario file and every
// test() title appears as a `## Scenario:` heading VERBATIM — and vice versa (the compiler
// contract in scenarios/README.md, previously verified by hand at every checkup).
// The four accessibility specs are the registered exception: their titles are template literals instantiated per page, so their scenarios keep a placeholder heading
// (see scenarios/README.md). Their lint rule `sonarjs/assertions-in-tests` is off (the assert lives in the shared `scan()`), so every test body must call `scan(` here instead.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const testsDir = join(root, "tests");
const scenariosDir = join(root, "scenarios");
const ACCESSIBILITY_SPECS = new Set([
  "accessibility.spec.ts",
  "accessibility-detail.spec.ts",
  "accessibility-integrations.spec.ts",
  "accessibility-baselines.spec.ts",
]);

// Matches a top-level test declaration's double-quoted title (also when the title starts on
// the next line); modifier calls (`test.skip(`, `test.only(`) don't match — they are preceded by a dot.
// The quoted-string body is the unrolled `[^"\\]*(?:\\.[^"\\]*)*` form — linear, no alternation backtracking.
const TITLE_RE = /(?<![.\w])test\(\s*"([^"\\]*(?:\\.[^"\\]*)*)"/g;

let failures = 0;
const fail = (msg) => {
  failures += 1;
  console.error(`✗ ${msg}`);
};

/** The `test(` declarations of a source whose body (to the closing `});` at the declaration's own indentation) holds no `scan(` call. */
function testsWithoutScan(src) {
  const lines = src.split("\n");
  const missing = [];
  lines.forEach((line, i) => {
    const m = /^(\s*)test\(/.exec(line);
    if (!m) return;
    let end = i + 1;
    while (end < lines.length && !lines[end].startsWith(`${m[1]}});`)) end += 1;
    if (!lines.slice(i, end + 1).some((l) => l.includes("scan("))) missing.push(`line ${i + 1}`);
  });
  return missing;
}

const specs = readdirSync(testsDir).filter((f) => f.endsWith(".spec.ts"));
const scenarioFiles = new Set(
  readdirSync(scenariosDir).filter((f) => f.endsWith(".md") && f !== "README.md"),
);

for (const spec of specs) {
  const base = spec.replace(/\.spec\.ts$/, "");
  const scenarioName = `${base}.md`;
  if (!scenarioFiles.has(scenarioName)) {
    fail(`${spec}: missing scenarios/${scenarioName}`);
    continue;
  }
  scenarioFiles.delete(scenarioName);
  if (ACCESSIBILITY_SPECS.has(spec)) {
    for (const name of testsWithoutScan(readFileSync(join(testsDir, spec), "utf8"))) fail(`${spec}: a test body never calls scan(: ${name}`);
    continue;
  }

  const src = readFileSync(join(testsDir, spec), "utf8");
  const titles = [...src.matchAll(TITLE_RE)].map((m) => m[1]);
  const scenario = readFileSync(join(scenariosDir, scenarioName), "utf8");
  const headings = [...scenario.matchAll(/^## Scenario: (.+)$/gm)].map((m) => m[1].trimEnd());

  for (const t of titles) {
    if (!headings.includes(t)) fail(`${spec}: title has no matching heading in ${scenarioName}:\n    "${t}"`);
  }
  for (const h of headings) {
    if (!titles.includes(h)) fail(`scenarios/${scenarioName}: heading matches no test() title in ${spec}:\n    "${h}"`);
  }
  if (titles.length === 0) fail(`${spec}: no test() titles extracted — the checker's regex needs a look`);
}

for (const orphan of scenarioFiles) {
  fail(`scenarios/${orphan}: no matching tests/${orphan.replace(/\.md$/, ".spec.ts")}`);
}

if (failures === 0) {
  console.log(`✓ scenario parity: ${specs.length} specs ↔ scenarios in sync`);
} else {
  console.error(`${failures} scenario-parity failure(s)`);
  process.exit(1);
}
