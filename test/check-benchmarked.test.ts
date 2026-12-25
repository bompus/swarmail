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

const bumpDate = (isoDate: string) => {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

/** Replace one cell in a markdown table row (1-based column index after the row label). */
function mutateTableRowCell(
  doc: string,
  rowLabel: string,
  colIndex: number,
  transform: (cell: string) => string,
): string {
  const lines = doc.split("\n");
  let changed = false;
  const updated = lines.map((line) => {
    if (changed || !line.trimStart().startsWith("|")) {
      return line;
    }
    const parts = line.split("|");
    if (parts[1]?.trim() !== rowLabel || colIndex + 1 >= parts.length - 1) {
      return line;
    }
    const raw = parts[colIndex + 1]!;
    const trimmed = raw.trim();
    const next = transform(trimmed);
    if (next !== trimmed) {
      parts[colIndex + 1] = ` ${next} `;
      changed = true;
    }
    return parts.join("|");
  });
  return updated.join("\n");
}

/** Bump a displayed multiplier inside a cell like "38.6 ms (84×)" by one displayed unit. */
function bumpMultiplier(cell: string, delta: number): string {
  return cell.replace(/\((\d+(?:\.\d+)?)×\)/, (_, num: string) => {
    const decimals = num.includes(".") ? (num.split(".")[1]?.length ?? 0) : 0;
    const step = 10 ** -decimals;
    return `(${(Number(num) + delta * step).toFixed(decimals)}×)`;
  });
}

/** Bump Swarmail's send latency in the README performance table. */
function staleSend(readme: string): string {
  const mutated = readme.replace(/(\| \*\*Swarmail\*\*\s+\|\s+\*\*)([\d.]+)/, (_, head, ms) => {
    return `${head}${bumpDecimal(ms)}`;
  });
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
  copyFileSync(join(rootDir, "docs", "settings.md"), join(dir, "docs", "settings.md"));
  copyFileSync(join(rootDir, "docs", "benchmarks.md"), join(dir, "docs", "benchmarks.md"));
  const pkgVersion = (
    JSON.parse(readFileSync(join(rootDir, "package.json"), "utf8")) as { version: string }
  ).version;
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version: pkgVersion }) + "\n");
  writeFileSync(join(dir, "src", "index.ts"), "export const ok = true;\n");
  return dir;
}

test("current README.md and docs/benchmarks.md match bench/results/summary.json", () => {
  expect(checkDocNumbers({ rootDir })).toEqual([]);
});

test("stale headline figures in README.md fail the drift check", () => {
  const exp = loadExpectedFigures(rootDir);
  const readme = readFileSync(join(rootDir, "README.md"), "utf8");
  const rust = exp.readmeRows.find((r) => r.name === "mcp_agent_mail_rust")!;

  const mutations: [string, string][] = [
    ["Swarmail send cell", staleSend(readme)],
    ...Object.keys(rust.cells).map((column, i): [string, string] => [
      `Rust ${column} cell`,
      mutateTableRowCell(readme, rust.name, i + 1, (cell) => `${cell}9`),
    ]),
    ["missing row", readme.replace("| Project Relay ", "| Relay ")],
    ["rows out of order", readme.replace(/^(\| agentbus .*\n)(\| Project Relay .*\n)/m, "$2$1")],
    [
      "Performance measured date",
      readme.replace(
        `Measured on ${exp.measuredDate}`,
        `Measured on ${bumpDate(exp.measuredDate)}`,
      ),
    ],
    [
      "Chart alt text send value",
      readme.replace(`Send p50: ${exp.chartAlt.send[0]}`, `Send p50: ${exp.chartAlt.send[0]}9`),
    ],
  ];

  for (const [label, mutated] of mutations) {
    expect(mutated, `mutation "${label}" did not change README.md`).not.toBe(readme);
    const errors = checkDocNumbers({ rootDir, readmeText: mutated });
    expect(errors.length, `expected "${label}" mutation to fail`).toBeGreaterThan(0);
  }
});

test("the README idle CPU claim follows summary.json for a lead, a tie and a loss", () => {
  const dir = makeFixtureRepo();
  const summaryPath = join(dir, "bench", "results", "summary.json");
  const summary = JSON.parse(readFileSync(summaryPath, "utf8"));
  const readme = readFileSync(join(dir, "README.md"), "utf8");
  const lead = /Swarmail had the lowest\s+latency, [^.]*\.(?: It lost to [^.]*\.)?/;
  const claims = {
    lead: "Swarmail had the lowest latency, idle memory, idle CPU and startup time.",
    tie: "Swarmail had the lowest latency, idle memory and startup time.",
    loss: "Swarmail had the lowest latency, idle memory and startup time. It lost to Project Relay on idle CPU.",
  };
  for (const [outcome, relayIdle] of [
    ["lead", 30],
    ["tie", 10],
    ["loss", 0],
  ] as const) {
    summary.comparison.servers.swarmail.idleCpuMsPerMin = 10;
    summary.comparison.servers["project-relay"].idleCpuMsPerMin = relayIdle;
    writeFileSync(summaryPath, JSON.stringify(summary));
    for (const [claim, text] of Object.entries(claims)) {
      const wrong = checkDocNumbers({
        rootDir: dir,
        readmeText: readme.replace(lead, text),
      }).filter((e) => /Performance (lead|idle CPU loss)/.test(e));
      expect(wrong.length > 0, `${claim} claim with a ${outcome}`).toBe(claim !== outcome);
    }
  }
});

test("stale SWARMAIL_SYNCHRONOUS figures in docs/settings.md fail the drift check", () => {
  const { synchronous } = loadExpectedFigures(rootDir);
  const settings = readFileSync(join(rootDir, "docs", "settings.md"), "utf8");
  for (const mutated of [
    settings.replace(
      `(${synchronous.fullMs} ms instead`,
      `(${bumpDecimal(synchronous.fullMs)} ms instead`,
    ),
    settings.replace(`${synchronous.runtime})`, `${synchronous.runtime}1)`),
  ]) {
    expect(mutated).not.toBe(settings);
    expect(checkDocNumbers({ rootDir, settingsDocText: mutated })).toHaveLength(1);
  }
});

test("stale headline figures in docs/benchmarks.md fail the drift check", () => {
  const exp = loadExpectedFigures(rootDir);
  const benchDoc = readFileSync(join(rootDir, "docs", "benchmarks.md"), "utf8");
  const swarmail = exp.benchServers.find((s) => s.id === "swarmail")!;
  const rust = exp.benchServers.find((s) => s.id === "mcp_agent_mail_rust")!;
  const python = exp.benchServers.find((s) => s.id === "mcp_agent_mail")!;
  const altCommit = exp.commitShort === "deadbee" ? "feedbac" : "deadbee";

  const mutations: [string, string][] = [
    [
      "intro measured date",
      benchDoc.replace(
        `measured on ${exp.measuredDate}.`,
        `measured on ${bumpDate(exp.measuredDate)}.`,
      ),
    ],
    ["intro commit", benchDoc.replace(`[\`${exp.commitShort}\`]`, `[\`${altCommit}\`]`)],
    [
      "Summary Swarmail send p50",
      mutateTableRowCell(benchDoc, "Send, p50 ↓", 1, (cell) =>
        cell.replace(swarmail.sendMs, `${bumpDecimal(swarmail.sendMs.split(" ")[0]!)} ms`),
      ),
    ],
    [
      "Summary Rust search p50 trailing digit",
      mutateTableRowCell(benchDoc, "Search, p50 ↓", 5, (cell) =>
        cell.replace(rust.searchMs, rust.searchMs.replace(" ms", "9 ms")),
      ),
    ],
    [
      "Summary Python peak memory",
      mutateTableRowCell(benchDoc, "Peak memory (RSS) ↓", 4, (cell) =>
        cell.replace(python.peakMem, `${bumpInt(python.peakMem.split(" ")[0]!)} MiB`),
      ),
    ],
    [
      "Summary Rust peak memory multiplier drift",
      mutateTableRowCell(benchDoc, "Peak memory (RSS) ↓", 5, (cell) => bumpMultiplier(cell, 5)),
    ],
    [
      "Summary exact Idle CPU ratio off by one displayed step",
      mutateTableRowCell(benchDoc, "Idle CPU ↓", 4, (cell) => bumpMultiplier(cell, 1)),
    ],
    [
      "Summary exact Rust send p50 ratio off by one displayed step",
      mutateTableRowCell(benchDoc, "Send, p50 ↓", 5, (cell) => bumpMultiplier(cell, 1)),
    ],
    [
      "Summary exact agent-inbox send p50 ratio off by one displayed step",
      mutateTableRowCell(benchDoc, "Send, p50 ↓", 3, (cell) => bumpMultiplier(cell, -1)),
    ],
    [
      "Summary malformed decimal multiplier",
      mutateTableRowCell(benchDoc, "Idle memory (RSS) ↓", 5, (cell) =>
        cell.replace(/\(\d+(?:\.\d+)?×\)/, "(4.1.0×)"),
      ),
    ],
    [
      "Summary unexpected multiplier on Swarmail baseline",
      mutateTableRowCell(benchDoc, "Startup to healthy (hyperfine) ↓", 1, (cell) => `${cell} (9×)`),
    ],
    [
      "Summary unexpected multiplier on unavailable search",
      mutateTableRowCell(benchDoc, "Search, p50 ↓", 2, (cell) => `${cell} (2.0×)`),
    ],
    [
      "Summary columns out of order",
      benchDoc.replace(/\| agentbus(\s+)\| agent-inbox\*/, "| agent-inbox*$1| agentbus"),
    ],
    [
      "Summary missing row",
      benchDoc.replace("| Startup to healthy (hyperfine) ↓ |", "| Startup removed |"),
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

  const dir = makeFixtureRepo();
  writeFileSync(
    join(dir, "README.md"),
    staleSend(readFileSync(join(rootDir, "README.md"), "utf8")),
  );

  const stale = Bun.spawnSync([
    process.execPath,
    join(dir, "bench", "check-benchmarked.ts"),
    "--docs-only",
  ]);
  expect(stale.exitCode).toBe(1);
  expect(stale.stderr.toString()).toContain("README.md Performance Swarmail Send p50");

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
  const pkgVersion = (
    JSON.parse(readFileSync(join(rootDir, "package.json"), "utf8")) as { version: string }
  ).version;
  const bumpedVersion = bumpVersion(pkgVersion);
  const disclosure = `were measured on ${exp.release} and have not been remeasured for any later release.`;
  const ensureDisclosure = (text: string) =>
    text.replace(/\s+/g, " ").includes(disclosure)
      ? text
      : `${text}\n\nThese results ${disclosure}\n`;
  const stripDisclosure = (text: string) =>
    text.replace(
      new RegExp(disclosure.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+"), "g"),
      "were measured for this release.",
    );

  const dir = makeFixtureRepo();
  const readmeOriginal = readFileSync(join(dir, "README.md"), "utf8");
  const benchOriginal = readFileSync(join(dir, "docs", "benchmarks.md"), "utf8");

  // Without benchmarked.json: passes when both docs carry the older-commit disclosure derived from summary.json.
  writeFileSync(join(dir, "README.md"), ensureDisclosure(readmeOriginal));
  writeFileSync(join(dir, "docs", "benchmarks.md"), ensureDisclosure(benchOriginal));
  const labeled = Bun.spawnSync([process.execPath, join(dir, "bench", "check-benchmarked.ts")]);
  expect(labeled.exitCode).toBe(0);
  expect(labeled.stdout.toString()).toContain("explicitly labeled as not remeasured");

  // Dropping the disclosure fails the unrecorded release gate even if numbers still match.
  writeFileSync(join(dir, "README.md"), stripDisclosure(readmeOriginal));
  const missingDisclosure = Bun.spawnSync([
    process.execPath,
    join(dir, "bench", "check-benchmarked.ts"),
  ]);
  expect(missingDisclosure.exitCode).toBe(1);
  expect(missingDisclosure.stderr.toString()).toContain("benchmarked.json is absent");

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

  // Bind the fixture campaign commit to HEAD and remove the historical disclosure to simulate a freshly measured release.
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
  const readmeRecorded = stripDisclosure(
    readmeOriginal.replaceAll(exp.commit, headCommit).replaceAll(exp.commitShort, headShort),
  );
  const benchRecorded = stripDisclosure(
    benchOriginal.replaceAll(exp.commit, headCommit).replaceAll(exp.commitShort, headShort),
  );
  writeFileSync(join(dir, "README.md"), readmeRecorded);
  writeFileSync(join(dir, "docs", "benchmarks.md"), benchRecorded);

  const rec = Bun.spawnSync([
    process.execPath,
    join(dir, "bench", "check-benchmarked.ts"),
    "--record",
  ]);
  expect(rec.exitCode).toBe(0);
  expect(rec.stdout.toString()).toContain(`recorded version ${pkgVersion}`);

  const pass = Bun.spawnSync([process.execPath, join(dir, "bench", "check-benchmarked.ts")]);
  expect(pass.exitCode).toBe(0);
  expect(pass.stdout.toString()).toContain(`benchmarks recorded for version ${pkgVersion}`);
  expect(pass.stdout.toString()).toContain("headline figures match");

  // Stale README still fails even when benchmarked.json matches.
  writeFileSync(join(dir, "README.md"), staleSend(readmeRecorded));
  const stale = Bun.spawnSync([process.execPath, join(dir, "bench", "check-benchmarked.ts")]);
  expect(stale.exitCode).toBe(1);
  expect(stale.stderr.toString()).toContain("README.md Performance Swarmail Send p50");

  // Replacing campaign summary after recording invalidates verification.
  writeFileSync(join(dir, "README.md"), readmeRecorded);
  const originalSummaryText = readFileSync(summaryPath, "utf8");
  summaryJson.comparison.rpsRoundVariationPct = Number(exp.rpsRoundVariationPct) + 1;
  writeFileSync(summaryPath, JSON.stringify(summaryJson, null, 2) + "\n");
  const changedCampaign = Bun.spawnSync([
    process.execPath,
    join(dir, "bench", "check-benchmarked.ts"),
  ]);
  expect(changedCampaign.exitCode).toBe(1);
  expect(changedCampaign.stderr.toString()).toContain(`last recorded for version ${pkgVersion}`);
  writeFileSync(summaryPath, originalSummaryText);

  // Version bump invalidates recorded benchmarked.json.
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version: bumpedVersion }) + "\n");
  const bumped = Bun.spawnSync([process.execPath, join(dir, "bench", "check-benchmarked.ts")]);
  expect(bumped.exitCode).toBe(1);
  expect(bumped.stderr.toString()).toContain(`last recorded for version ${pkgVersion}`);

  // Uncommitted edits to src/ invalidate recorded benchmarked.json and block --record without overwriting it.
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version: pkgVersion }) + "\n");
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
