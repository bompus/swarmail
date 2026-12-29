import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkDocNumbers,
  checkReleaseBenchmarkGate,
  loadExpectedFigures,
} from "../bench/check-benchmarked.ts";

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

const bumpVersion = (v: string) => {
  const parts = v.split(".");
  const last = Number(parts.at(-1) ?? 0) + 1;
  return [...parts.slice(0, -1), String(last)].join(".");
};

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
});

test("a release needs the code that was measured", () => {
  const exp = loadExpectedFigures(rootDir);
  const dir = makeFixtureRepo();
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=test",
        "-c",
        "user.email=test@example.com",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: dir, encoding: "utf8" },
    ).trim();
  const source = join(dir, "src", "index.ts");
  const commitSource = (text: string) => {
    writeFileSync(source, text);
    git("add", "src", "scripts");
    git("commit", "-q", "-m", "change");
  };
  const check = () => {
    const run = Bun.spawnSync([process.execPath, join(dir, "bench", "check-benchmarked.ts")]);
    return { exitCode: run.exitCode, output: `${run.stdout}${run.stderr}` };
  };
  const order = join(dir, "scripts", "swarmail.order");
  mkdirSync(join(dir, "scripts"));
  writeFileSync(order, "one\n");
  git("init", "-q");
  commitSource("export const ok = true;\n");
  const summaryFile = join(dir, "bench", "results", "summary.json");
  const setRuntime = (from: string, to: string) =>
    writeFileSync(summaryFile, readFileSync(summaryFile, "utf8").replaceAll(from, to));
  setRuntime(exp.runtime, `Bun ${Bun.version}`);

  // The measured commit is not in this repository.
  expect(check()).toMatchObject({
    exitCode: 1,
    output: expect.stringContaining("cannot read the measured commit"),
  });

  const measured = git("rev-parse", "HEAD");
  for (const file of ["README.md", "docs/benchmarks.md", "bench/results/summary.json"]) {
    const text = readFileSync(join(dir, file), "utf8");
    writeFileSync(
      join(dir, file),
      text
        .replaceAll(exp.commit, measured)
        .replaceAll(exp.commitShort, measured.slice(0, 7))
        .replaceAll(exp.runtime, `Bun ${Bun.version}`),
    );
  }
  expect(check()).toMatchObject({
    exitCode: 0,
    output: expect.stringContaining("the code and the build are those measured"),
  });

  commitSource("// A comment changes no speed.\nexport const ok = true;\n");
  expect(check().exitCode).toBe(0);

  // A figure that differs from the results fails, with the same code too.
  const readme = readFileSync(join(dir, "README.md"), "utf8");
  writeFileSync(join(dir, "README.md"), staleSend(readme));
  expect(check()).toMatchObject({
    exitCode: 1,
    output: expect.stringContaining("README.md Performance Swarmail Send p50"),
  });
  writeFileSync(join(dir, "README.md"), readme);

  writeFileSync(join(dir, "src", "main.ts"), "export const entry = true;\n");
  expect(check()).toMatchObject({
    exitCode: 1,
    output: expect.stringContaining("uncommitted changes"),
  });
  rmSync(join(dir, "src", "main.ts"));

  commitSource("export const ok = false;\n");
  expect(check()).toMatchObject({
    exitCode: 1,
    output: expect.stringContaining("measure again"),
  });

  writeFileSync(order, "two\n");
  commitSource("export const ok = true;\n");
  expect(check()).toMatchObject({
    exitCode: 1,
    output: expect.stringContaining("measure again"),
  });

  // Bun puts the value of NODE_ENV into the code that it prints, unless told not to.
  writeFileSync(order, "one\n");
  commitSource('if (process.env.NODE_ENV === "development") work();\n');
  const conditional = git("rev-parse", "HEAD");
  writeFileSync(summaryFile, readFileSync(summaryFile, "utf8").replaceAll(measured, conditional));
  expect(checkReleaseBenchmarkGate(dir).ok).toBe(true);
  setRuntime(`Bun ${Bun.version}`, "Bun 1.4.2");
  expect(checkReleaseBenchmarkGate(dir).message).toContain("measured with Bun 1.4.2");
  setRuntime("Bun 1.4.2", `Bun ${Bun.version}`);
  commitSource("if (true) work();\n");
  expect(checkReleaseBenchmarkGate(dir).message).toContain("measure again");
});
