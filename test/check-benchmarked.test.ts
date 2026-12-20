import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkDocNumbers, loadExpectedFigures } from "../bench/check-benchmarked.ts";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const bumpDecimal = (s: string) => {
  const decimals = s.includes(".") ? (s.split(".")[1]?.length ?? 0) : 0;
  return (Number(s) + 10 ** -decimals).toFixed(decimals);
};

const bumpInt = (s: string) => (Number(s.replace(/,/g, "")) + 1).toLocaleString("en-US");

const bumpVersion = (v: string) => {
  const parts = v.split(".");
  const last = Number(parts.at(-1) ?? 0) + 1;
  return [...parts.slice(0, -1), String(last)].join(".");
};

function makeStaleReadme(exp: ReturnType<typeof loadExpectedFigures>) {
  const readme = readFileSync(join(rootDir, "README.md"), "utf8");
  const from = `a send took ${exp.lead.sendMs} ms`;
  const to = `a send took ${bumpDecimal(exp.lead.sendMs)} ms`;
  const mutated = readme.replace(from, to);
  expect(mutated).not.toBe(readme);
  return mutated;
}

function makeFixtureRepo() {
  const dir = mkdtempSync(join(tmpdir(), "swarmail-bench-gate-"));
  temps.push(dir);
  mkdirSync(join(dir, "bench", "results"), { recursive: true });
  mkdirSync(join(dir, "docs"), { recursive: true });
  mkdirSync(join(dir, "src"), { recursive: true });
  copyFileSync(
    join(rootDir, "bench", "check-benchmarked.ts"),
    join(dir, "bench", "check-benchmarked.ts"),
  );
  copyFileSync(
    join(rootDir, "bench", "results", "summary.json"),
    join(dir, "bench", "results", "summary.json"),
  );
  copyFileSync(join(rootDir, "README.md"), join(dir, "README.md"));
  copyFileSync(join(rootDir, "docs", "benchmarks.md"), join(dir, "docs", "benchmarks.md"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "0.11.1" }) + "\n");
  writeFileSync(join(dir, "src", "index.ts"), "export const ok = true;\n");
  return dir;
}

test("current README.md and docs/benchmarks.md match bench/results/summary.json", () => {
  expect(checkDocNumbers({ rootDir })).toEqual([]);
});

test("stale headline figures in README.md fail the drift check", () => {
  const exp = loadExpectedFigures(rootDir);
  const readme = readFileSync(join(rootDir, "README.md"), "utf8");
  const rustLatency = exp.readmeLatencyRows.find((r) => r.name === "Rust Agent Mail")!;
  const agentbusRps = exp.readmeThroughputRows.find((r) => r.name === "agentbus")!;
  const pythonMem = exp.readmeMemoryRows.find((r) => r.name === "Python Agent Mail")!;
  const relayStartup = exp.readmeStartupRows.find((r) => r.name === "Project Relay")!;

  const mutations: [string, string][] = [
    ["lead send latency", makeStaleReadme(exp)],
    [
      "lead search extra trailing digit",
      readme.replace(
        `and a search ${exp.lead.searchMs} ms`,
        `and a search ${exp.lead.searchMs}9 ms`,
      ),
    ],
    [
      "lead startup extra leading digit",
      readme.replace(`started in ${exp.lead.startupMs} ms`, `started in 1${exp.lead.startupMs} ms`),
    ],
    [
      "lead idle memory",
      readme.replace(
        `idled at ${exp.lead.idleMiB} MiB`,
        `idled at ${bumpInt(exp.lead.idleMiB)} MiB`,
      ),
    ],
    [
      "SWARMAIL_SYNCHRONOUS full latency",
      readme.replace(
        `(${exp.synchronous.fullMs} ms instead of ${exp.synchronous.normalMs} ms, ${exp.synchronous.runtime})`,
        `(${bumpDecimal(exp.synchronous.fullMs)} ms instead of ${exp.synchronous.normalMs} ms, ${exp.synchronous.runtime})`,
      ),
    ],
    [
      "SWARMAIL_SYNCHRONOUS runtime trailing digit",
      readme.replace(`${exp.synchronous.runtime})`, `${exp.synchronous.runtime}1)`),
    ],
    [
      "Performance measured date",
      readme.replace(`Measured on ${exp.measuredDate}`, "Measured on 2026-10-05"),
    ],
    [
      "Latency table competitor cell",
      readme.replace(
        new RegExp(`(\\| ${rustLatency.name}\\s+\\|\\s+)${rustLatency.send}(\\s+\\|)`),
        `$1${bumpInt(rustLatency.send)}$2`,
      ),
    ],
    [
      "Throughput table competitor cell",
      readme.replace(
        new RegExp(`(\\| ${agentbusRps.name}\\s+\\|\\s+)${agentbusRps.send}(\\s+\\|)`),
        `$1${bumpInt(agentbusRps.send)}$2`,
      ),
    ],
    [
      "Memory table competitor cell",
      readme.replace(
        new RegExp(`(\\| ${pythonMem.name}\\s+\\|\\s+)${pythonMem.idle}(\\s+\\|)`),
        `$1${bumpInt(pythonMem.idle)}$2`,
      ),
    ],
    [
      "Startup table competitor mean",
      readme.replace(
        new RegExp(
          `(\\| ${relayStartup.name}\\s+\\|\\s+)${relayStartup.mean.replaceAll(".", "\\.")} ± ${relayStartup.sd.replaceAll(".", "\\.")}(\\s+\\|)`,
        ),
        `$1${bumpDecimal(relayStartup.mean)} ± ${relayStartup.sd}$2`,
      ),
    ],
    [
      "Startup harness mean",
      readme.replace(
        `The harness without a server takes ${exp.hyperfineWrapper.mean} ± ${exp.hyperfineWrapper.sd} ms`,
        `The harness without a server takes ${bumpDecimal(exp.hyperfineWrapper.mean)} ± ${exp.hyperfineWrapper.sd} ms`,
      ),
    ],
    [
      "Chart alt text send value",
      readme.replace(
        `Send p50: ${exp.chartAlt.send[0]}`,
        `Send p50: Swarmail ${bumpDecimal(exp.lead.sendMs)} ms`,
      ),
    ],
  ];

  for (const [label, mutated] of mutations) {
    expect(mutated, `mutation "${label}" did not change README.md`).not.toBe(readme);
    const errors = checkDocNumbers({ rootDir, readmeText: mutated });
    expect(errors.length, `expected "${label}" mutation to fail`).toBeGreaterThan(0);
  }
});

test("stale headline figures in docs/benchmarks.md fail the drift check", () => {
  const exp = loadExpectedFigures(rootDir);
  const benchDoc = readFileSync(join(rootDir, "docs", "benchmarks.md"), "utf8");
  const swarmail = exp.benchServers.find((s) => s.id === "swarmail")!;
  const rust = exp.benchServers.find((s) => s.id === "mcp_agent_mail_rust")!;
  const python = exp.benchServers.find((s) => s.id === "mcp_agent_mail")!;

  const mutations: [string, string][] = [
    [
      "intro measured date",
      benchDoc.replace(`measured on ${exp.measuredDate} UTC.`, "measured on 2026-10-05 UTC."),
    ],
    ["intro commit", benchDoc.replace(`[\`${exp.commitShort}\`]`, "[`deadbee`]")],
    [
      "Summary Swarmail send p50",
      benchDoc.replace(
        `| Send, p50                      | ${swarmail.sendMs}`,
        `| Send, p50                      | ${bumpDecimal(swarmail.sendMs.split(" ")[0]!)} ms`,
      ),
    ],
    [
      "Summary Rust search p50 trailing digit",
      benchDoc.replace(
        `| Search, p50                    | ${swarmail.searchMs}    | ${rust.searchMs}`,
        `| Search, p50                    | ${swarmail.searchMs}    | ${rust.searchMs.replace(" ms", "9 ms")}`,
      ),
    ],
    [
      "Summary Python peak memory",
      benchDoc.replace(
        `| Peak memory (RSS)              | ${swarmail.peakMem}    | ${rust.peakMem} (10×)       | ${python.peakMem}`,
        `| Peak memory (RSS)              | ${swarmail.peakMem}    | ${rust.peakMem} (10×)       | ${bumpInt(python.peakMem.split(" ")[0]!)} MiB`,
      ),
    ],
    [
      "Summary Rust peak memory multiplier drift",
      benchDoc.replace(
        `| Peak memory (RSS)              | ${swarmail.peakMem}    | ${rust.peakMem} (10×)`,
        `| Peak memory (RSS)              | ${swarmail.peakMem}    | ${rust.peakMem} (25×)`,
      ),
    ],
    [
      "Summary exact Idle CPU ratio off by 0.1",
      benchDoc.replace("80 ms/min (2.0×)", "80 ms/min (2.1×)"),
    ],
    [
      "Summary exact Rust send p50 ratio off by 1",
      benchDoc.replace("38.6 ms (84×)", "38.6 ms (85×)"),
    ],
    [
      "Summary exact agent-inbox send p50 ratio off by 0.1",
      benchDoc.replace("2.26 ms (5.0×)", "2.26 ms (4.9×)"),
    ],
    [
      "Summary malformed decimal multiplier",
      benchDoc.replace("190 MiB (5.9×)", "190 MiB (4.1.0×)"),
    ],
    [
      "Summary unexpected multiplier on Swarmail baseline",
      benchDoc.replace(
        `| Startup to healthy (hyperfine) | ${swarmail.startup}`,
        `| Startup to healthy (hyperfine) | ${swarmail.startup} (9×)`,
      ),
    ],
    [
      "Summary unexpected multiplier on unavailable search",
      benchDoc.replace(
        "no search tool     | no search tool",
        "no search tool (2.0×) | no search tool",
      ),
    ],
    [
      "Summary missing row",
      benchDoc.replace("| Startup to healthy (hyperfine) |", "| Startup removed |"),
    ],
    [
      "Setup Bun version",
      benchDoc.replace(`and ${exp.runtime}.`, `and ${bumpVersion(exp.runtime)}.`),
    ],
  ];

  for (const [label, mutated] of mutations) {
    expect(mutated, `mutation "${label}" did not change docs/benchmarks.md`).not.toBe(benchDoc);
    const errors = checkDocNumbers({ rootDir, benchmarksDocText: mutated });
    expect(errors.length, `expected "${label}" mutation to fail`).toBeGreaterThan(0);
  }
});

test("CLI --docs-only exits 0 on current repo and exits 1 on stale README or invalid flags", () => {
  const ok = Bun.spawnSync([
    process.execPath,
    join(rootDir, "bench", "check-benchmarked.ts"),
    "--docs-only",
  ]);
  expect(ok.exitCode).toBe(0);
  expect(ok.stdout.toString()).toContain("headline figures match");

  const exp = loadExpectedFigures(rootDir);
  const dir = makeFixtureRepo();
  writeFileSync(join(dir, "README.md"), makeStaleReadme(exp));

  const stale = Bun.spawnSync([
    process.execPath,
    join(dir, "bench", "check-benchmarked.ts"),
    "--docs-only",
  ]);
  expect(stale.exitCode).toBe(1);
  expect(stale.stderr.toString()).toContain("README.md lead headline");

  const unknown = Bun.spawnSync([
    process.execPath,
    join(dir, "bench", "check-benchmarked.ts"),
    "--unknown",
  ]);
  expect(unknown.exitCode).toBe(1);
  expect(unknown.stderr.toString()).toContain("unknown argument: --unknown");

  const combined = Bun.spawnSync([
    process.execPath,
    join(dir, "bench", "check-benchmarked.ts"),
    "--record",
    "--docs-only",
  ]);
  expect(combined.exitCode).toBe(1);
  expect(combined.stderr.toString()).toContain("cannot be combined");
});

test("CLI default release gate enforces disclosure or recorded version/srcTree and doc drift", () => {
  const exp = loadExpectedFigures(rootDir);
  const dir = makeFixtureRepo();

  // Without benchmarked.json: passes when README and docs/benchmarks.md carry the older-commit disclosure.
  const labeled = Bun.spawnSync([process.execPath, join(dir, "bench", "check-benchmarked.ts")]);
  expect(labeled.exitCode).toBe(0);
  expect(labeled.stdout.toString()).toContain("explicitly labeled as not remeasured");

  // Dropping the disclosure fails the release gate even if numbers still match.
  const readmeOriginal = readFileSync(join(dir, "README.md"), "utf8");
  writeFileSync(
    join(dir, "README.md"),
    readmeOriginal.replace(
      "have not been remeasured for 0.2.0 or any later release.",
      "were measured recently.",
    ),
  );
  const missingDisclosure = Bun.spawnSync([
    process.execPath,
    join(dir, "bench", "check-benchmarked.ts"),
  ]);
  expect(missingDisclosure.exitCode).toBe(1);
  expect(missingDisclosure.stderr.toString()).toContain("benchmarked.json is absent");
  writeFileSync(join(dir, "README.md"), readmeOriginal);

  // With --record: refuses to certify a historical campaign whose commit/src tree does not match HEAD:src.
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["add", "src/index.ts"], { cwd: dir });
  execFileSync(
    "git",
    ["-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-q", "-m", "init"],
    { cwd: dir },
  );

  const mismatchedRecord = Bun.spawnSync([
    process.execPath,
    join(dir, "bench", "check-benchmarked.ts"),
    "--record",
  ]);
  expect(mismatchedRecord.exitCode).toBe(1);
  expect(mismatchedRecord.stderr.toString()).toContain("cannot record benchmarks");

  // Bind the fixture campaign commit and docs to the fixture HEAD commit so --record matches HEAD:src.
  const headCommit = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
    cwd: dir,
  }).trim();
  const headShort = headCommit.slice(0, 7);
  const summaryPath = join(dir, "bench", "results", "summary.json");
  const summaryJson = JSON.parse(readFileSync(summaryPath, "utf8"));
  summaryJson.comparison.commit = headCommit;
  summaryJson.comparison.commitShort = headShort;
  writeFileSync(summaryPath, JSON.stringify(summaryJson, null, 2) + "\n");
  const readmeMatched = readmeOriginal
    .replaceAll(exp.commit, headCommit)
    .replaceAll(exp.commitShort, headShort);
  const benchMatched = readFileSync(join(dir, "docs", "benchmarks.md"), "utf8")
    .replaceAll(exp.commit, headCommit)
    .replaceAll(exp.commitShort, headShort);
  writeFileSync(join(dir, "README.md"), readmeMatched);
  writeFileSync(join(dir, "docs", "benchmarks.md"), benchMatched);

  const rec = Bun.spawnSync([
    process.execPath,
    join(dir, "bench", "check-benchmarked.ts"),
    "--record",
  ]);
  expect(rec.exitCode).toBe(0);
  expect(rec.stdout.toString()).toContain("recorded version 0.11.1");

  const pass = Bun.spawnSync([process.execPath, join(dir, "bench", "check-benchmarked.ts")]);
  expect(pass.exitCode).toBe(0);
  expect(pass.stdout.toString()).toContain("benchmarks recorded for version 0.11.1");
  expect(pass.stdout.toString()).toContain("headline figures match");

  // Stale README still fails even when benchmarked.json matches.
  writeFileSync(
    join(dir, "README.md"),
    readmeMatched.replace(
      `a send took ${exp.lead.sendMs} ms`,
      `a send took ${bumpDecimal(exp.lead.sendMs)} ms`,
    ),
  );
  const stale = Bun.spawnSync([process.execPath, join(dir, "bench", "check-benchmarked.ts")]);
  expect(stale.exitCode).toBe(1);
  expect(stale.stderr.toString()).toContain("README.md lead headline");

  // Replacing campaign summary after recording invalidates verification.
  writeFileSync(join(dir, "README.md"), readmeMatched);
  const originalSummaryText = readFileSync(summaryPath, "utf8");
  summaryJson.comparison.rpsRoundVariationPct = 30;
  writeFileSync(summaryPath, JSON.stringify(summaryJson, null, 2) + "\n");
  const changedCampaign = Bun.spawnSync([
    process.execPath,
    join(dir, "bench", "check-benchmarked.ts"),
  ]);
  expect(changedCampaign.exitCode).toBe(1);
  expect(changedCampaign.stderr.toString()).toContain("last recorded for version 0.11.1");
  writeFileSync(summaryPath, originalSummaryText);

  // Version bump invalidates recorded benchmarked.json.
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "0.12.0" }) + "\n");
  const bumped = Bun.spawnSync([process.execPath, join(dir, "bench", "check-benchmarked.ts")]);
  expect(bumped.exitCode).toBe(1);
  expect(bumped.stderr.toString()).toContain("last recorded for version 0.11.1");

  // Uncommitted edits to src/ invalidate recorded benchmarked.json and block --record without overwriting it.
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "0.11.1" }) + "\n");
  const priorRecord = readFileSync(join(dir, "bench", "results", "benchmarked.json"), "utf8");
  writeFileSync(join(dir, "src", "index.ts"), "export const ok = false;\n");
  const dirtyRecord = Bun.spawnSync([
    process.execPath,
    join(dir, "bench", "check-benchmarked.ts"),
    "--record",
  ]);
  expect(dirtyRecord.exitCode).toBe(1);
  expect(dirtyRecord.stderr.toString()).toContain("cannot record benchmarks");
  expect(readFileSync(join(dir, "bench", "results", "benchmarked.json"), "utf8")).toBe(priorRecord);
  const dirty = Bun.spawnSync([process.execPath, join(dir, "bench", "check-benchmarked.ts")]);
  expect(dirty.exitCode).toBe(1);
  expect(dirty.stderr.toString()).toContain("uncommitted or untracked changes in src/");

  // Untracked source files (e.g. src/main.ts) also block --record and invalidate verification.
  execFileSync("git", ["checkout", "--", "src/index.ts"], { cwd: dir });
  writeFileSync(join(dir, "src", "main.ts"), "export const entry = true;\n");
  const untrackedRecord = Bun.spawnSync([
    process.execPath,
    join(dir, "bench", "check-benchmarked.ts"),
    "--record",
  ]);
  expect(untrackedRecord.exitCode).toBe(1);
  expect(untrackedRecord.stderr.toString()).toContain("cannot record benchmarks");
  expect(readFileSync(join(dir, "bench", "results", "benchmarked.json"), "utf8")).toBe(priorRecord);
  const untrackedCheck = Bun.spawnSync([
    process.execPath,
    join(dir, "bench", "check-benchmarked.ts"),
  ]);
  expect(untrackedCheck.exitCode).toBe(1);
  expect(untrackedCheck.stderr.toString()).toContain("uncommitted or untracked changes in src/");
});
