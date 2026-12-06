// The runner CPU of a CI job, for `ci-times.mjs --by-cpu` (Astrolabe WHY 4): the same job runs on CPUs of very different speed, so a median over a mixed sample
// can move with the draw of runners rather than with the code. Every job's "Runner facts" step logs `runner: <model>; N logical CPUs; ...`; this reads that line from the
// job's log (`gh run view --job <id> --log`) once and caches it, because a finished job's runner never changes. Node built-ins only.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

/**
 * Speed classes by CPU model, in the order they are tried (the first pattern that matches the lscpu "Model name" wins; case-insensitive, some runners print it in capitals). The measured speeds are in build-times.md
 * "Astrolabe WHY 4" (EPYC 7763 about 1.6 times slower than 9V45). A model that matches none is its own bucket, named by the model, so a new runner type shows up.
 */
export const CPU_CLASSES = [
  { name: "fast", pattern: /Xeon.*\b697[35]P/i },
  { name: "mid", pattern: /Xeon.*\b(8370C|8573C)\b|EPYC 9V(45|74)\b/i },
  { name: "slow", pattern: /EPYC 7763\b/i },
];

/** The bucket of a CPU model: "fast", "mid", "slow", the model itself when no class knows it, or "unknown" without one. */
export function cpuBucket(model) {
  if (!model || model === "?") return "unknown";
  return CPU_CLASSES.find((c) => c.pattern.test(model))?.name ?? model.replace(/\(R\)|\(TM\)/g, "").replace(/\s+/g, " ").trim();
}

/** The model out of a job log: the "Runner facts" line (`runner: <model>; 4 logical CPUs; ...`), or undefined when the log has none. */
export function parseCpu(log) {
  return /runner: (.+?); \d+ logical CPUs/.exec(log)?.[1].trim();
}

/** The cache file: job id -> CPU model ("?" for a log that is gone, so it is not asked for again). Outside the repo, shared by every worktree like timings.tsv. */
export function cachePath() {
  return join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "astrolabe", "ci-runner-cpu.json");
}

export function loadCache(file = cachePath()) {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  } catch {
    return {};
  }
}

export function saveCache(cache, file = cachePath()) {
  mkdirSync(dirname(file), { recursive: true });
  // Write then rename, so a run interrupted mid-write never leaves a half file (which loadCache would read as an empty cache).
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(cache)}\n`);
  renameSync(tmp, file);
}
