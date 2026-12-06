#!/usr/bin/env node
// GitHub Actions job durations for the `ci` (and `e2e`) workflows, with trend and budget flags.
// Read-only: `gh run list` / `gh run view` only. Needs an authenticated `gh` and node >= 18.
// Budgets come from budgets.json (the one place). `--by-cpu` also reads each job's runner CPU (cached) and reports per CPU bucket. See .claude/docs/build-times.md.
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import {
  ANALYSIS_ALIGN,
  ANALYSIS_HEADER,
  BUDGETS,
  analyse,
  analysisRow,
  budgetFor,
  fmtDur,
  table,
} from "./lib.mjs";
import { cpuBucket, loadCache, parseCpu, saveCache } from "./runner-cpu.mjs";

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));

const USAGE = `Usage: node scripts/timings/ci-times.mjs [options]
  --limit N          successful runs per workflow to analyse (default 30)
  --branch NAME      only runs on this branch (e.g. master)
  --workflows LIST   comma-separated workflow names (default ci,e2e)
  --tsv              print the raw rows (created, sha, event, branch, job, seconds) instead of the table
  --steps JOB        also print the slowest steps of JOB in its latest successful run
  --by-cpu           also report each job's medians per runner CPU bucket (fast / mid / slow, from the "Runner facts" step of the job's log,
                     fetched once per job with gh and cached in ~/.cache/astrolabe/ci-runner-cpu.json); --tsv then gains a cpu column
  --repo OWNER/NAME  passed to gh as -R (default: the repository of the current directory)
  -h, --help`;

const { values: opts } = parseArgs({
  options: {
    limit: { type: "string", default: "30" },
    branch: { type: "string" },
    workflows: { type: "string", default: "ci,e2e" },
    tsv: { type: "boolean", default: false },
    steps: { type: "string" },
    "by-cpu": { type: "boolean", default: false },
    repo: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
});
if (opts.help) {
  console.log(USAGE);
  process.exit(0);
}
const limit = Number.parseInt(opts.limit, 10);
if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
  console.error("--limit must be an integer between 1 and 500");
  process.exit(2);
}

async function gh(args) {
  const full = opts.repo ? [...args, "-R", opts.repo] : args;
  try {
    const { stdout } = await execFileAsync("gh", full, { maxBuffer: 256 * 1024 * 1024 });
    return JSON.parse(stdout);
  } catch (err) {
    console.error(`gh ${args.slice(0, 2).join(" ")} failed: ${String(err.stderr || err.message).trim()}`);
    process.exit(1);
  }
}

const RUN_FIELDS = "databaseId,number,status,conclusion,headBranch,headSha,event,createdAt,startedAt,updatedAt";

function listRuns(workflow, extra) {
  const args = ["run", "list", "--workflow", workflow, "--json", RUN_FIELDS, ...extra];
  if (opts.branch) args.push("--branch", opts.branch);
  return gh(args);
}

async function ghText(args) {
  const full = opts.repo ? [...args, "-R", opts.repo] : args;
  const { stdout } = await execFileAsync("gh", full, { maxBuffer: 256 * 1024 * 1024 });
  return stdout;
}

async function jobsOf(run) {
  const { jobs } = await gh(["run", "view", String(run.databaseId), "--json", "jobs"]);
  return jobs;
}

/** Run `fn` over `items` with at most `n` in flight; results keep input order. */
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const seconds = (from, to) => (Date.parse(to) - Date.parse(from)) / 1000;

/** timeout-minutes per job, read from the workflow file (a tiny indentation-based scan). */
function workflowTimeouts(workflow) {
  const file = join(here, "..", "..", ".github", "workflows", `${workflow}.yml`);
  const found = new Set(BUDGETS.historicTimeoutMinutes.map((m) => m * 60));
  if (!existsSync(file)) return found;
  let inJobs = false;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (/^jobs:/.test(line)) inJobs = true;
    else if (inJobs) {
      const m = /^ {4}timeout-minutes:\s*(\d+)/.exec(line);
      if (m) found.add(Number(m[1]) * 60);
    }
  }
  return found;
}

async function collect(workflow) {
  const successful = await listRuns(workflow, ["--status", "success", "--limit", String(limit)]);
  if (successful.length === 0) return { workflow, successful, rows: [], others: [] };
  const oldest = successful.map((r) => r.createdAt).sort()[0];
  const recent = await listRuns(workflow, ["--limit", String(limit * 2)]);
  const others = recent.filter((r) => r.conclusion !== "success" && r.createdAt >= oldest);

  const jobLists = await pool(successful, 8, jobsOf);
  const rows = [];
  const walls = [];
  successful.forEach((run, i) => {
    const ok = jobLists[i].filter((j) => j.conclusion === "success" && j.startedAt && j.completedAt);
    for (const j of ok) {
      rows.push({ run, job: j.name, jobId: j.databaseId, seconds: seconds(j.startedAt, j.completedAt) });
    }
    if (workflow === "ci" && ok.length > 0) {
      const start = Math.min(...ok.map((j) => Date.parse(j.startedAt)));
      const end = Math.max(...ok.map((j) => Date.parse(j.completedAt)));
      walls.push({ run, job: "(run wall)", seconds: (end - start) / 1000 });
    }
  });

  // Non-success runs: find timed-out jobs (a job stopped right at a timeout-minutes value).
  const timeouts = workflowTimeouts(workflow);
  // A cancelled run is a concurrency cancellation (a newer push superseded it), never a timeout:
  // a job that hits timeout-minutes ends its run as a failure, so cancelled runs are skipped.
  const finished = others.filter((r) => r.status === "completed" && r.conclusion !== "cancelled");
  const otherJobs = await pool(finished, 8, jobsOf);
  finished.forEach((run, i) => {
    run.timedOut = otherJobs[i]
      .filter((j) => (j.conclusion === "cancelled" || j.conclusion === "timed_out") && j.startedAt && j.completedAt)
      .map((j) => ({ job: j.name, seconds: seconds(j.startedAt, j.completedAt), conclusion: j.conclusion }))
      .filter(
        (j) => j.conclusion === "timed_out" || [...timeouts].some((t) => j.seconds >= t - 45 && j.seconds <= t + 90),
      );
  });
  return { workflow, successful, rows, walls, others };
}

/**
 * Sets `row.cpu` (the CPU model) and `row.bucket` on every job row: from the cache, else from the job's log ("Runner facts"; an expired log is cached as "?",
 * any other failure leaves the job in the "unknown" bucket for this run only).
 */
async function attachCpu(all) {
  const cache = loadCache();
  const rows = all.flatMap((c) => c.rows).filter((r) => r.jobId !== undefined);
  const missing = [...new Set(rows.filter((r) => cache[r.jobId] === undefined).map((r) => r.jobId))];
  if (missing.length > 0) console.error(`reading the runner CPU of ${missing.length} job log(s) (cached afterwards)...`);
  let failed = 0;
  await pool(missing, 6, async (id) => {
    try {
      cache[id] = parseCpu(await ghText(["run", "view", "--job", String(id), "--log"])) ?? "?";
    } catch (err) {
      // A log past its retention answers HTTP 410/404 (read from gh's stderr only: the message carries the job id, which may contain "404"): remember it.
      // Anything else (network, a 5xx, rate limit) is never cached and is asked again next time.
      if (/\bHTTP (404|410)\b|logs? (has|have )?expired/i.test(String(err.stderr ?? ""))) cache[id] = "?";
      else failed += 1;
    }
  });
  if (missing.length > 0) saveCache(cache);
  if (failed > 0) console.error(`${failed} job log(s) could not be read (bucket "unknown"); run again to retry them`);
  for (const r of rows) {
    r.cpu = cache[r.jobId] ?? "?";
    r.bucket = cpuBucket(r.cpu);
  }
}

function tsv(all) {
  const lines = [`created\tsha\tevent\tbranch\tjob\tseconds${opts["by-cpu"] ? "\tcpu" : ""}`];
  const rows = all.flatMap((c) => c.rows).sort((a, b) => a.run.createdAt.localeCompare(b.run.createdAt));
  for (const row of rows) {
    const { run, job, seconds: s } = row;
    lines.push([run.createdAt, run.headSha.slice(0, 7), run.event, run.headBranch, job, Math.round(s), ...(opts["by-cpu"] ? [row.cpu] : [])].join("\t"));
  }
  return lines.join("\n");
}

/**
 * The same medians per job AND runner CPU bucket, so a TREND compares like with like: a bucket's rows hold only the runs that drew that kind of runner
 * (`(run wall)` has no single runner and is not listed). The legend names the models behind each bucket.
 */
function byCpuReport(c) {
  const groups = new Map();
  const models = new Map();
  for (const r of [...c.rows].sort((a, b) => a.run.createdAt.localeCompare(b.run.createdAt))) {
    const key = `${r.job}\t${r.bucket}`;
    if (!groups.has(key)) groups.set(key, { job: r.job, bucket: r.bucket, samples: [] });
    groups.get(key).samples.push(r.seconds);
    if (!models.has(r.bucket)) models.set(r.bucket, new Set());
    models.get(r.bucket).add(r.cpu);
  }
  const order = { fast: 0, mid: 1, slow: 2 };
  const rank = (b) => order[b] ?? 3;
  const rows = [...groups.values()]
    .map((g) => {
      const budget = budgetFor("ci", g.job);
      return { ...g, budget, a: analyse(g.samples, budget) };
    })
    .sort((x, y) => x.job.localeCompare(y.job) || rank(x.bucket) - rank(y.bucket) || x.bucket.localeCompare(y.bucket));
  const header = ["job", "cpu", ...ANALYSIS_HEADER.slice(1)];
  const body = rows.map((g) => {
    const [, ...rest] = analysisRow(g.job, g.a, g.budget);
    return [g.job, g.bucket, ...rest];
  });
  const legend = [...models]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([bucket, set]) => `  ${bucket}: ${[...set].map((m) => (m === "?" ? "no CPU line or log gone" : m)).join("; ")}`);
  return ["", `${c.workflow} per runner CPU (n = runs that drew that CPU; "median 5" / "prev 5" within the bucket):`, table(header, body, ["l", "l", ...ANALYSIS_ALIGN.slice(1)]), ...legend].join("\n");
}

function report(c) {
  const out = [];
  const span = c.successful.map((r) => r.createdAt.slice(0, 10)).sort();
  out.push(
    `${c.workflow}: ${c.successful.length} successful run(s)${opts.branch ? ` on ${opts.branch}` : ""}` +
      (span.length ? `, ${span[0]} .. ${span[span.length - 1]}` : ""),
  );
  if (c.successful.length === 0) return out.join("\n");

  const byJob = new Map();
  for (const r of [...c.rows, ...c.walls].sort((a, b) => a.run.createdAt.localeCompare(b.run.createdAt))) {
    if (!byJob.has(r.job)) byJob.set(r.job, []);
    byJob.get(r.job).push(r.seconds);
  }
  const analysed = [...byJob].map(([job, samples]) => {
    const budget = budgetFor("ci", job);
    return { job, budget, a: analyse(samples, budget) };
  });
  analysed.sort((x, y) => y.a.recent - x.a.recent);
  out.push(table(ANALYSIS_HEADER, analysed.map((x) => analysisRow(x.job, x.a, x.budget)), ANALYSIS_ALIGN));

  if (opts["by-cpu"]) out.push(byCpuReport(c));

  const counted = {};
  for (const r of c.others) counted[r.conclusion || r.status] = (counted[r.conclusion || r.status] || 0) + 1;
  const timedOut = c.others.filter((r) => r.timedOut?.length);
  out.push(
    `not counted (same window): ${
      Object.keys(counted).length
        ? Object.entries(counted)
            .map(([k, v]) => `${v} ${k}`)
            .join(", ")
        : "none"
    }`,
  );
  for (const r of timedOut) {
    for (const j of r.timedOut) {
      out.push(
        `  TIMEOUT? run #${r.number} ${r.headSha.slice(0, 7)} (${r.event}, ${r.headBranch}): job ${j.job} stopped after ${fmtDur(j.seconds)} (${j.conclusion})`,
      );
    }
  }
  return out.join("\n");
}

async function stepsReport(all) {
  const found = all
    .flatMap((c) => c.rows.map((r) => ({ ...r, workflow: c.workflow })))
    .filter((r) => r.job === opts.steps)
    .sort((a, b) => b.run.createdAt.localeCompare(a.run.createdAt))[0];
  if (!found) return `--steps: no successful run of job "${opts.steps}"`;
  const jobs = await jobsOf(found.run);
  const job = jobs.find((j) => j.name === opts.steps);
  const steps = job.steps
    .filter((s) => s.startedAt && s.completedAt)
    .map((s) => ({ name: s.name, seconds: seconds(s.startedAt, s.completedAt) }))
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 12);
  const total = seconds(job.startedAt, job.completedAt);
  // Step budgets live under `ci-steps` in budgets.json, keyed "<job>/<step name>" (steps without a row show "-").
  const flag = (b, seconds) => (!b ? "" : seconds > b.alarm ? "OVER ALARM" : seconds > b.target ? "over target" : "");
  return [
    `slowest steps of ${opts.steps}, run #${found.run.number} ${found.run.headSha.slice(0, 7)} (job ${fmtDur(total)})`,
    table(
      ["step", "time", "share", "target", "alarm", "flag"],
      steps.map((s) => {
        const b = budgetFor("ci-steps", `${opts.steps}/${s.name}`);
        return [
          s.name,
          fmtDur(s.seconds),
          `${Math.round((s.seconds / total) * 100)}%`,
          b ? fmtDur(b.target) : "-",
          b ? fmtDur(b.alarm) : "-",
          flag(b, s.seconds),
        ];
      }),
      ["l", "r", "r", "r", "r", "l"],
    ),
  ].join("\n");
}

const all = [];
for (const workflow of opts.workflows.split(",").map((w) => w.trim()).filter(Boolean)) {
  all.push(await collect(workflow));
}
if (opts["by-cpu"]) await attachCpu(all);

if (opts.tsv) {
  console.log(tsv(all));
} else {
  console.log(all.map(report).join("\n\n"));
  if (opts.steps) console.log(`\n${await stepsReport(all)}`);
}
