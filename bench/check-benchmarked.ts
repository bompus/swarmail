// Release and doc-drift gate:
// - `bun bench/check-benchmarked.ts --docs-only` verifies headline benchmark figures in README.md, docs/settings.md and docs/benchmarks.md
//   directly against bench/results/summary.json (wired into `bun run check` and CI).
// - `bun bench/check-benchmarked.ts --record` stores the package version and git tree of src/ in bench/results/benchmarked.json.
// - `bun bench/check-benchmarked.ts` runs both the release provenance check and the doc-drift check (used by release.yml).
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface StartupStats {
  mean: number;
  sd: number;
  min: number;
  max: number;
}

export interface ServerMetrics {
  readmeName: string;
  benchName: string;
  inReadmeCharts: boolean;
  startupHyperfineMs: StartupStats;
  readyInProcessMs: number;
  idleMemoryMiB: number;
  idleCpuMsPerMin: number;
  seedLoadMs: number;
  latencyMs: {
    send: number;
    fetch: number;
    list: number;
    search: number | null;
  };
  throughputRps: {
    send: number;
    fetch: number;
    list: number;
    search: number | null;
  };
  timedCpuSec: number;
  peakMemoryMiB: number;
}

export interface BenchmarkSummary {
  comparison: {
    measuredDate: string;
    commit: string;
    commitShort: string;
    beforeTag: string;
    runtime: string;
    workload: {
      agents: number;
      seedMessages: number;
      finalMessages: number;
    };
    rpsRoundVariationPct: number;
    hyperfineWrapperMs: StartupStats;
    servers: Record<string, ServerMetrics>;
  };
  synchronous: {
    measuredDate: string;
    runtime: string;
    normalSendP50Ms: number;
    fullSendP50Ms: number;
  };
}

interface RatioSpec {
  num: number;
  den: number;
  exact?: boolean;
  numHalf?: number;
  denHalf?: number;
}

/** Half-ULP uncertainty of a 3-significant-figure recorded value in docs/benchmarks.md. */
const halfUlp = (v: number): number => {
  if (v < 1) {
    return 0.0005;
  }
  if (v < 10) {
    return 0.005;
  }
  if (v < 100) {
    return 0.05;
  }
  return 0.5;
};

/** SHA-256 digest of bench/results/summary.json to bind a recorded benchmark proof to its campaign data. */
function summaryDigest(rootDir: string): string {
  return createHash("sha256")
    .update(readFileSync(join(rootDir, "bench", "results", "summary.json")))
    .digest("hex");
}

/** Return tracked modifications and untracked files under src/. */
function findDirtySourceFiles(rootDir: string): string[] {
  return execFileSync("git", ["status", "--porcelain", "--untracked-files=all", "--", "src"], {
    encoding: "utf8",
    cwd: rootDir,
  })
    .trimEnd()
    .split(/\r?\n/)
    .filter((line) => line.length > 0);
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const collapseWs = (s: string) => s.replace(/\s+/g, " ");
const fmtInt = (n: number) => Math.round(n).toLocaleString("en-US");

/** Two significant digits (README latency, memory, startup headlines). */
export const fmtReadmeShort = (v: number): string => {
  if (v < 1) {
    return v.toFixed(2);
  }
  if (v < 10) {
    return v.toFixed(1);
  }
  return fmtInt(v);
};

/** README throughput table: round >= 1000 to nearest 100, exact int < 1000, 1 decimal < 10. */
export const fmtReadmeRps = (v: number): string => {
  if (v >= 1000) {
    return fmtInt(Math.round(v / 100) * 100);
  }
  if (v < 10) {
    return v.toFixed(1);
  }
  return fmtInt(v);
};

/** README chart startup label: ms under 500 ms, seconds at or above 500 ms. */
export const fmtStartupChart = (ms: number): string => {
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(1)} s`;
  }
  if (ms >= 500) {
    return `${(ms / 1000).toFixed(2)} s`;
  }
  return `${fmtInt(ms)} ms`;
};

/** Three significant digits (docs/benchmarks.md Summary table). */
export const fmtBenchSummary = (v: number): string => {
  if (v < 1) {
    return v.toFixed(3);
  }
  if (v < 10) {
    return v.toFixed(2);
  }
  if (v < 100) {
    return v.toFixed(1);
  }
  return fmtInt(v);
};

const readSummary = (rootDir: string): BenchmarkSummary =>
  JSON.parse(readFileSync(join(rootDir, "bench", "results", "summary.json"), "utf8"));

const BENCH_SERVER_ORDER = [
  "swarmail",
  "mcp_agent_mail_rust",
  "mcp_agent_mail",
  "agent-inbox",
  "agentbus",
  "project-relay",
] as const;

const requireServer = (servers: Record<string, ServerMetrics>, id: string): ServerMetrics => {
  const entry = servers[id];
  if (!entry) {
    throw new Error(`bench/results/summary.json is missing server "${id}"`);
  }
  return entry;
};

/** Derive every expected headline and table figure directly from bench/results/summary.json. */
export function loadExpectedFigures(rootDir: string) {
  const summary = readSummary(rootDir);
  const { comparison, synchronous } = summary;
  const swarmail = requireServer(comparison.servers, "swarmail");
  const allServers = BENCH_SERVER_ORDER.map((id) => ({
    id,
    ...requireServer(comparison.servers, id),
  }));
  const chartServers = allServers.filter((s) => s.inReadmeCharts);

  const bySendLatency = [...chartServers].sort((a, b) => a.latencyMs.send - b.latencyMs.send);
  const bySearchLatency = chartServers
    .filter((s) => s.latencyMs.search !== null)
    .sort((a, b) => (a.latencyMs.search ?? 0) - (b.latencyMs.search ?? 0));
  const bySendRps = [...chartServers].sort((a, b) => b.throughputRps.send - a.throughputRps.send);
  const byIdleMem = [...chartServers].sort((a, b) => a.idleMemoryMiB - b.idleMemoryMiB);
  const byStartup = [...allServers].sort(
    (a, b) => a.startupHyperfineMs.mean - b.startupHyperfineMs.mean,
  );
  const byStartupChart = [...chartServers].sort(
    (a, b) => a.startupHyperfineMs.mean - b.startupHyperfineMs.mean,
  );

  return {
    measuredDate: comparison.measuredDate,
    commit: comparison.commit,
    commitShort: comparison.commitShort,
    beforeTag: comparison.beforeTag,
    runtime: comparison.runtime,
    workload: {
      agents: fmtInt(comparison.workload.agents),
      seedMessages: fmtInt(comparison.workload.seedMessages),
      finalMessages: fmtInt(comparison.workload.finalMessages),
    },
    rpsRoundVariationPct: String(comparison.rpsRoundVariationPct),
    hyperfineWrapper: {
      mean: comparison.hyperfineWrapperMs.mean.toFixed(1),
      sd: comparison.hyperfineWrapperMs.sd.toFixed(1),
      min: comparison.hyperfineWrapperMs.min.toFixed(1),
      max: comparison.hyperfineWrapperMs.max.toFixed(1),
    },
    lead: {
      sendMs: fmtReadmeShort(swarmail.latencyMs.send),
      searchMs: fmtReadmeShort(swarmail.latencyMs.search ?? 0),
      startupMs: fmtReadmeShort(swarmail.startupHyperfineMs.mean),
      idleMiB: fmtReadmeShort(swarmail.idleMemoryMiB),
    },
    synchronous: {
      runtime: synchronous.runtime,
      normalMs: synchronous.normalSendP50Ms.toFixed(2),
      fullMs: synchronous.fullSendP50Ms.toFixed(2),
    },
    readmeLatencyRows: bySendLatency.map((s) => ({
      name: s.readmeName,
      ours: s.id === "swarmail",
      send: fmtReadmeShort(s.latencyMs.send),
      fetch: fmtReadmeShort(s.latencyMs.fetch),
      search: s.latencyMs.search === null ? "—" : fmtReadmeShort(s.latencyMs.search),
    })),
    readmeThroughputRows: bySendRps.map((s) => ({
      name: s.readmeName,
      ours: s.id === "swarmail",
      send: fmtReadmeRps(s.throughputRps.send),
      fetch: fmtReadmeRps(s.throughputRps.fetch),
      search: s.throughputRps.search === null ? "—" : fmtReadmeRps(s.throughputRps.search),
    })),
    readmeMemoryRows: byIdleMem.map((s) => ({
      name: s.readmeName,
      ours: s.id === "swarmail",
      idle: fmtReadmeShort(s.idleMemoryMiB),
      peak: fmtReadmeShort(s.peakMemoryMiB),
    })),
    readmeStartupRows: byStartup.map((s) => ({
      name: s.readmeName,
      ours: s.id === "swarmail",
      mean: s.startupHyperfineMs.mean.toFixed(1),
      sd: s.startupHyperfineMs.sd.toFixed(1),
      min: s.startupHyperfineMs.min.toFixed(1),
      max: s.startupHyperfineMs.max.toFixed(1),
    })),
    chartAlt: {
      send: bySendLatency.map((s) => `${s.readmeName} ${fmtReadmeShort(s.latencyMs.send)} ms`),
      search: bySearchLatency.map(
        (s) => `${s.readmeName} ${fmtReadmeShort(s.latencyMs.search ?? 0)} ms`,
      ),
      startup: byStartupChart.map(
        (s) => `${s.readmeName} ${fmtStartupChart(s.startupHyperfineMs.mean)}`,
      ),
      idle: byIdleMem.map((s) => `${s.readmeName} ${fmtReadmeShort(s.idleMemoryMiB)} MiB`),
    },
    benchServers: allServers.map((s) => ({
      id: s.id,
      benchName: s.benchName,
      startup: `${fmtBenchSummary(s.startupHyperfineMs.mean)} ms`,
      ready: `${fmtBenchSummary(s.readyInProcessMs)} ms`,
      idleMem: `${fmtBenchSummary(s.idleMemoryMiB)} MiB`,
      idleCpu: `${fmtInt(s.idleCpuMsPerMin)} ms/min`,
      seedLoad: `${fmtBenchSummary(s.seedLoadMs)} ms`,
      sendMs: `${fmtBenchSummary(s.latencyMs.send)} ms`,
      fetchMs: `${fmtBenchSummary(s.latencyMs.fetch)} ms`,
      listMs: `${fmtBenchSummary(s.latencyMs.list)} ms`,
      searchMs:
        s.latencyMs.search === null
          ? "no search tool"
          : `${fmtBenchSummary(s.latencyMs.search)} ms`,
      sendRps: `${fmtBenchSummary(s.throughputRps.send)} req/s`,
      fetchRps: `${fmtBenchSummary(s.throughputRps.fetch)} req/s`,
      listRps: `${fmtBenchSummary(s.throughputRps.list)} req/s`,
      searchRps:
        s.throughputRps.search === null
          ? "no search tool"
          : `${fmtBenchSummary(s.throughputRps.search)} req/s`,
      timedCpu: `${fmtBenchSummary(s.timedCpuSec)} s`,
      peakMem: `${fmtBenchSummary(s.peakMemoryMiB)} MiB`,
    })),
  };
}

/** Extract a markdown table row by its first-column label, returning trimmed cells. */
function findTableRow(markdown: string, firstCell: string): string[] | null {
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.trimStart().startsWith("|")) {
      continue;
    }
    const cells = line
      .split("|")
      .slice(1, -1)
      .map((c) => c.trim());
    if (cells[0] === firstCell) {
      return cells;
    }
  }
  return null;
}

/** Slice a markdown section starting at a heading line up to the next heading of same or higher level. */
function extractSection(markdown: string, heading: string): string {
  const level = heading.match(/^#+/)?.[0].length ?? 2;
  const start = markdown.indexOf(`\n${heading}\n`);
  const idx = start !== -1 ? start + 1 : markdown.startsWith(`${heading}\n`) ? 0 : -1;
  if (idx === -1) {
    return "";
  }
  const rest = markdown.slice(idx + heading.length);
  const nextHeading = new RegExp(`\\n#{1,${level}} `);
  const match = nextHeading.exec(rest);
  return match ? rest.slice(0, match.index) : rest;
}

/**
 * Verify headline benchmark figures in README.md, docs/settings.md and docs/benchmarks.md against bench/results/summary.json.
 * Returns an array of mismatch strings (empty when everything matches).
 */
export function checkDocNumbers(opts: {
  rootDir: string;
  readmeText?: string;
  benchmarksDocText?: string;
  settingsDocText?: string;
}): string[] {
  const exp = loadExpectedFigures(opts.rootDir);
  const readme = opts.readmeText ?? readFileSync(join(opts.rootDir, "README.md"), "utf8");
  const benchDoc =
    opts.benchmarksDocText ?? readFileSync(join(opts.rootDir, "docs", "benchmarks.md"), "utf8");
  const settingsDoc =
    opts.settingsDocText ?? readFileSync(join(opts.rootDir, "docs", "settings.md"), "utf8");
  const readmeProse = collapseWs(readme);
  const benchProse = collapseWs(benchDoc);
  const errors: string[] = [];

  /** Match an exact phrase while preventing partial numeric/version tokens at either edge. */
  const expectExact = (label: string, haystack: string, needle: string) => {
    const prefix = /^\d/.test(needle) ? "(?<![\\d.])" : "";
    const suffix = /\d$/.test(needle) ? "(?![\\d.])" : "";
    const re = new RegExp(`${prefix}${escapeRe(needle)}${suffix}`);
    if (!re.test(haystack)) {
      errors.push(`${label}: expected ${JSON.stringify(needle)}`);
    }
  };

  /** Match a cell value with digit/dot token boundaries so extra digits fail. */
  const expectCell = (label: string, cell: string | undefined, expected: string) => {
    if (cell === undefined) {
      errors.push(`${label}: missing cell (expected ${JSON.stringify(expected)})`);
      return;
    }
    const prefix = /^\d/.test(expected) ? "(?<![\\d.])" : "";
    const suffix = /\d$/.test(expected) ? "(?![\\d.])" : "";
    const re = new RegExp(`^${prefix}${escapeRe(expected)}${suffix}$`);
    if (!re.test(cell)) {
      errors.push(`${label}: got ${JSON.stringify(cell)}, expected ${JSON.stringify(expected)}`);
    }
  };

  /** Match a Summary cell: exact measured value, plus a strictly validated multiplier when applicable. */
  const expectSummaryCell = (
    label: string,
    cell: string | undefined,
    expectedValue: string,
    ratioSpec?: RatioSpec | null,
  ) => {
    if (cell === undefined) {
      errors.push(`${label}: missing cell (expected ${JSON.stringify(expectedValue)})`);
      return;
    }
    if (ratioSpec == null) {
      if (cell !== expectedValue) {
        errors.push(
          `${label}: got ${JSON.stringify(cell)}, expected ${JSON.stringify(expectedValue)}`,
        );
      }
      return;
    }
    const re = new RegExp(`^${escapeRe(expectedValue)} \\((\\d+(?:\\.\\d+)?)×\\)†?$`);
    const m = re.exec(cell);
    if (!m?.[1]) {
      errors.push(
        `${label}: got ${JSON.stringify(cell)}, expected ${JSON.stringify(expectedValue)} with valid multiplier`,
      );
      return;
    }
    const shownText = m[1];
    const shown = Number(shownText);
    const numHalf = ratioSpec.exact ? 0 : (ratioSpec.numHalf ?? halfUlp(ratioSpec.num));
    const denHalf = ratioSpec.exact ? 0 : (ratioSpec.denHalf ?? halfUlp(ratioSpec.den));
    const lo = (ratioSpec.num - numHalf) / (ratioSpec.den + denHalf);
    const hi = (ratioSpec.num + numHalf) / (ratioSpec.den - denHalf);
    const isInteger = !shownText.includes(".");
    if ((shown >= 10 && !isInteger) || (shown < 10 && !/^\d+\.\d$/.test(shownText))) {
      errors.push(
        `${label}: multiplier ${shownText}× has unexpected precision for ratio ${(ratioSpec.num / ratioSpec.den).toFixed(2)}×`,
      );
      return;
    }
    const halfStep = shown >= 10 ? 0.5 : 0.05;
    if (shown + halfStep < lo - 1e-9 || shown - halfStep > hi + 1e-9) {
      errors.push(
        `${label}: multiplier ${shownText}× outside input-precision interval [${lo.toFixed(2)}×, ${hi.toFixed(2)}×]`,
      );
    }
  };

  // --- README.md lead and docs/settings.md ---
  expectExact(
    "README.md lead headline",
    readmeProse,
    `Measured before the ${exp.beforeTag} release, a send took ${exp.lead.sendMs} ms and a search ${exp.lead.searchMs} ms at the median, it started in ${exp.lead.startupMs} ms and it idled at ${exp.lead.idleMiB} MiB.`,
  );
  expectExact(
    "docs/settings.md SWARMAIL_SYNCHRONOUS row",
    collapseWs(settingsDoc),
    `(${exp.synchronous.fullMs} ms instead of ${exp.synchronous.normalMs} ms, ${exp.synchronous.runtime})`,
  );

  // --- README.md Performance intro, chart alt text, and tables ---
  expectExact(
    "README.md Performance date and commit",
    readmeProse,
    `Measured on ${exp.measuredDate} at [\`${exp.commitShort}\`](https://github.com/bompus/swarmail/tree/${exp.commit}).`,
  );
  expectExact(
    "README.md Performance workload",
    readmeProse,
    `(${exp.workload.agents} agents, ${exp.workload.seedMessages} seed messages, ${exp.workload.finalMessages} messages by the end).`,
  );
  expectExact(
    "README.md Performance RPS variation",
    readmeProse,
    `Requests per second varied by up to ${exp.rpsRoundVariationPct}% between rounds of the same server.`,
  );
  expectExact(
    "README.md benchmark chart alt text",
    readmeProse,
    `Send p50: ${exp.chartAlt.send.join(", ")}. Search p50: ${exp.chartAlt.search.join(", ")}; agentbus and Project Relay have no search tool. Startup: ${exp.chartAlt.startup.join(", ")}. Idle memory: ${exp.chartAlt.idle.join(", ")}.`,
  );

  const latencySection = extractSection(readme, "### Latency");
  for (const row of exp.readmeLatencyRows) {
    const label = row.ours ? `**${row.name}**` : row.name;
    const cells = findTableRow(latencySection, label);
    if (!cells) {
      errors.push(`README.md Latency table: missing row for ${row.name}`);
      continue;
    }
    const wrap = (v: string) => (row.ours ? `**${v}**` : v);
    expectCell(`README.md Latency ${row.name} Send`, cells[1], wrap(row.send));
    expectCell(`README.md Latency ${row.name} Inbox`, cells[2], wrap(row.fetch));
    expectCell(`README.md Latency ${row.name} Search`, cells[3], wrap(row.search));
  }

  const throughputSection = extractSection(readme, "### Throughput");
  for (const row of exp.readmeThroughputRows) {
    const label = row.ours ? `**${row.name}**` : row.name;
    const cells = findTableRow(throughputSection, label);
    if (!cells) {
      errors.push(`README.md Throughput table: missing row for ${row.name}`);
      continue;
    }
    const wrap = (v: string) => (row.ours ? `**${v}**` : v);
    expectCell(`README.md Throughput ${row.name} Send`, cells[1], wrap(row.send));
    expectCell(`README.md Throughput ${row.name} Inbox`, cells[2], wrap(row.fetch));
    expectCell(`README.md Throughput ${row.name} Search`, cells[3], wrap(row.search));
  }

  const memorySection = extractSection(readme, "### Memory");
  for (const row of exp.readmeMemoryRows) {
    const label = row.ours ? `**${row.name}**` : row.name;
    const cells = findTableRow(memorySection, label);
    if (!cells) {
      errors.push(`README.md Memory table: missing row for ${row.name}`);
      continue;
    }
    const wrap = (v: string) => (row.ours ? `**${v}**` : v);
    expectCell(`README.md Memory ${row.name} Idle`, cells[1], wrap(row.idle));
    expectCell(`README.md Memory ${row.name} Peak`, cells[2], wrap(row.peak));
  }

  const startupSection = extractSection(readme, "### Startup");
  for (const row of exp.readmeStartupRows) {
    const label = row.ours ? `**${row.name}**` : row.name;
    const cells = findTableRow(startupSection, label);
    if (!cells) {
      errors.push(`README.md Startup table: missing row for ${row.name}`);
      continue;
    }
    const wrap = (v: string) => (row.ours ? `**${v}**` : v);
    expectCell(
      `README.md Startup ${row.name} Mean ± SD`,
      cells[1],
      wrap(`${row.mean} ± ${row.sd}`),
    );
    expectCell(`README.md Startup ${row.name} Min`, cells[2], wrap(row.min));
    expectCell(`README.md Startup ${row.name} Max`, cells[3], wrap(row.max));
  }
  expectExact(
    "README.md Startup harness line",
    readmeProse,
    `The harness without a server takes ${exp.hyperfineWrapper.mean} ± ${exp.hyperfineWrapper.sd} ms (min ${exp.hyperfineWrapper.min}, max ${exp.hyperfineWrapper.max}).`,
  );

  // --- docs/benchmarks.md intro, Summary table, workload, setup ---
  expectExact("docs/benchmarks.md intro date", benchProse, `measured on ${exp.measuredDate} UTC.`);
  expectExact(
    "docs/benchmarks.md intro commit",
    benchProse,
    `Swarmail was measured at [\`${exp.commitShort}\`](https://github.com/bompus/swarmail/tree/${exp.commit}).`,
  );
  expectExact(
    "docs/benchmarks.md Servers Swarmail row",
    benchProse,
    `[\`${exp.commitShort}\`](https://github.com/bompus/swarmail/tree/${exp.commit}), compiled with ${exp.runtime}`,
  );
  expectExact(
    "docs/benchmarks.md Workload counts",
    benchProse,
    `One project with ${exp.workload.agents} agents. Each server starts on empty storage, loads the same ${exp.workload.seedMessages} seed messages,`,
  );
  expectExact(
    "docs/benchmarks.md Workload final message count",
    benchProse,
    `By the end each store holds ${exp.workload.finalMessages} messages:`,
  );
  expectExact("docs/benchmarks.md Setup runtime", benchProse, `and ${exp.runtime}.`);

  const summary = readSummary(opts.rootDir);
  const swarmailRaw = requireServer(summary.comparison.servers, "swarmail");
  const summarySection = extractSection(benchDoc, "## Summary");
  const summaryRows: Array<{
    rowLabel: string;
    field: keyof (typeof exp.benchServers)[number];
    ratio: (srv: ServerMetrics) => RatioSpec | null;
  }> = [
    {
      rowLabel: "Startup to healthy (hyperfine)",
      field: "startup",
      ratio: (s) => ({
        num: s.startupHyperfineMs.mean,
        den: swarmailRaw.startupHyperfineMs.mean,
        numHalf: 0.05,
        denHalf: 0.05,
      }),
    },
    {
      rowLabel: "Ready, timed in-process",
      field: "ready",
      ratio: (s) => ({ num: s.readyInProcessMs, den: swarmailRaw.readyInProcessMs }),
    },
    {
      rowLabel: "Idle memory (RSS)",
      field: "idleMem",
      ratio: (s) => ({ num: s.idleMemoryMiB, den: swarmailRaw.idleMemoryMiB }),
    },
    {
      rowLabel: "Idle CPU",
      field: "idleCpu",
      ratio: (s) =>
        s.idleCpuMsPerMin === 0
          ? null
          : { num: s.idleCpuMsPerMin, den: swarmailRaw.idleCpuMsPerMin, exact: true },
    },
    {
      rowLabel: "Load 250 seed messages",
      field: "seedLoad",
      ratio: (s) => ({ num: s.seedLoadMs, den: swarmailRaw.seedLoadMs }),
    },
    {
      rowLabel: "Send, p50",
      field: "sendMs",
      ratio: (s) => ({
        num: s.latencyMs.send,
        den: swarmailRaw.latencyMs.send,
        exact: true,
      }),
    },
    {
      rowLabel: "Fetch inbox, p50",
      field: "fetchMs",
      ratio: (s) => ({ num: s.latencyMs.fetch, den: swarmailRaw.latencyMs.fetch }),
    },
    {
      rowLabel: "List agents, p50",
      field: "listMs",
      ratio: (s) => ({ num: s.latencyMs.list, den: swarmailRaw.latencyMs.list }),
    },
    {
      rowLabel: "Search, p50",
      field: "searchMs",
      ratio: (s) =>
        s.latencyMs.search === null || swarmailRaw.latencyMs.search === null
          ? null
          : { num: s.latencyMs.search, den: swarmailRaw.latencyMs.search },
    },
    {
      rowLabel: "Send, 8 clients",
      field: "sendRps",
      ratio: (s) => ({ num: swarmailRaw.throughputRps.send, den: s.throughputRps.send }),
    },
    {
      rowLabel: "Fetch inbox, 8 clients",
      field: "fetchRps",
      ratio: (s) => ({ num: swarmailRaw.throughputRps.fetch, den: s.throughputRps.fetch }),
    },
    {
      rowLabel: "List agents, 8 clients",
      field: "listRps",
      ratio: (s) => ({ num: swarmailRaw.throughputRps.list, den: s.throughputRps.list }),
    },
    {
      rowLabel: "Search, 8 clients",
      field: "searchRps",
      ratio: (s) =>
        s.throughputRps.search === null || swarmailRaw.throughputRps.search === null
          ? null
          : { num: swarmailRaw.throughputRps.search, den: s.throughputRps.search },
    },
    {
      rowLabel: "CPU for the timed calls",
      field: "timedCpu",
      ratio: (s) => ({ num: s.timedCpuSec, den: swarmailRaw.timedCpuSec }),
    },
    {
      rowLabel: "Peak memory (RSS)",
      field: "peakMem",
      ratio: (s) => ({ num: s.peakMemoryMiB, den: swarmailRaw.peakMemoryMiB }),
    },
  ];

  for (const { rowLabel, field, ratio } of summaryRows) {
    const cells = findTableRow(summarySection, rowLabel);
    if (!cells) {
      errors.push(`docs/benchmarks.md Summary: missing row "${rowLabel}"`);
      continue;
    }
    exp.benchServers.forEach((srv, idx) => {
      const raw = requireServer(summary.comparison.servers, srv.id);
      expectSummaryCell(
        `docs/benchmarks.md Summary "${rowLabel}" ${srv.benchName}`,
        cells[idx + 1],
        String(srv[field]),
        srv.id === "swarmail" ? null : ratio(raw),
      );
    });
  }

  return errors;
}

/**
 * Full release benchmark provenance check:
 * - If bench/results/benchmarked.json exists, package.json version and HEAD:src tree must match it.
 * - Otherwise, both README.md and docs/benchmarks.md must disclose that results were measured at the
 *   older commit and have not been remeasured for newer releases (matching CONTRIBUTING.md).
 */
export function checkReleaseBenchmarkGate(opts: {
  rootDir: string;
  readmeText?: string;
  benchmarksDocText?: string;
}): { ok: boolean; message: string } {
  const { rootDir } = opts;
  const recordedFile = join(rootDir, "bench", "results", "benchmarked.json");
  if (existsSync(recordedFile)) {
    const { version } = JSON.parse(readFileSync(join(rootDir, "package.json"), "utf8")) as {
      version: string;
    };
    const srcTree = execFileSync("git", ["rev-parse", "HEAD:src"], {
      encoding: "utf8",
      cwd: rootDir,
    }).trim();
    const recorded = JSON.parse(readFileSync(recordedFile, "utf8")) as {
      version?: string;
      srcTree?: string;
      comparisonCommit?: string;
      summarySha256?: string;
      date?: string;
    };
    const summary = readSummary(rootDir);
    const currentDigest = summaryDigest(rootDir);
    if (
      recorded.version !== version ||
      recorded.srcTree !== srcTree ||
      recorded.comparisonCommit !== summary.comparison.commit ||
      recorded.summarySha256 !== currentDigest
    ) {
      return {
        ok: false,
        message: `the benchmarks were last recorded for version ${recorded.version}, src tree ${recorded.srcTree}, campaign ${recorded.comparisonCommit ?? "none"}; current state is version ${version}, src tree ${srcTree}, campaign ${summary.comparison.commit}. Re-run them, then \`bun bench/check-benchmarked.ts --record\``,
      };
    }
    const dirtySrc = findDirtySourceFiles(rootDir);
    if (dirtySrc.length > 0) {
      return {
        ok: false,
        message: `uncommitted or untracked changes in src/ invalidate recorded benchmarks:\n  ${dirtySrc.join("\n  ")}`,
      };
    }
    return { ok: true, message: `benchmarks recorded for version ${version} (${recorded.date})` };
  }

  const exp = loadExpectedFigures(rootDir);
  const readme = collapseWs(opts.readmeText ?? readFileSync(join(rootDir, "README.md"), "utf8"));
  const benchDoc = collapseWs(
    opts.benchmarksDocText ?? readFileSync(join(rootDir, "docs", "benchmarks.md"), "utf8"),
  );
  const disclosure = `have not been remeasured for ${exp.beforeTag} or any later release.`;
  if (!readme.includes(disclosure) || !benchDoc.includes(disclosure)) {
    return {
      ok: false,
      message: `bench/results/benchmarked.json is absent and README.md / docs/benchmarks.md do not disclose that measurements at ${exp.commitShort} ${disclosure}`,
    };
  }
  return {
    ok: true,
    message: `benchmarks at ${exp.commitShort} (${exp.measuredDate}) explicitly labeled as not remeasured`,
  };
}

function main() {
  const rootDir = fileURLToPath(new URL("..", import.meta.url));
  const rawArgs = process.argv.slice(2);
  const allowed = new Set(["--record", "--docs-only"]);
  for (const arg of rawArgs) {
    if (!allowed.has(arg)) {
      console.error(
        `unknown argument: ${arg}. Usage: bun bench/check-benchmarked.ts [--record | --docs-only]`,
      );
      process.exit(1);
    }
  }
  const args = new Set(rawArgs);
  if (args.has("--record") && args.has("--docs-only")) {
    console.error("--record and --docs-only cannot be combined");
    process.exit(1);
  }

  if (args.has("--record")) {
    const dirtySrc = findDirtySourceFiles(rootDir);
    if (dirtySrc.length > 0) {
      console.error(
        `cannot record benchmarks while src/ has uncommitted or untracked changes:\n  ${dirtySrc.join("\n  ")}`,
      );
      process.exit(1);
    }
    const file = join(rootDir, "bench", "results", "benchmarked.json");
    const { version } = JSON.parse(readFileSync(join(rootDir, "package.json"), "utf8")) as {
      version: string;
    };
    const srcTree = execFileSync("git", ["rev-parse", "HEAD:src"], {
      encoding: "utf8",
      cwd: rootDir,
    }).trim();
    const summary = readSummary(rootDir);
    let measuredSrcTree: string;
    try {
      measuredSrcTree = execFileSync("git", ["rev-parse", `${summary.comparison.commit}:src`], {
        encoding: "utf8",
        cwd: rootDir,
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    } catch {
      console.error(
        `cannot record benchmarks: comparison commit ${summary.comparison.commit} from bench/results/summary.json is not resolvable in git`,
      );
      process.exit(1);
    }
    if (measuredSrcTree !== srcTree) {
      console.error(
        `cannot record benchmarks: HEAD:src (${srcTree}) does not match measured campaign ${summary.comparison.commit}:src (${measuredSrcTree})`,
      );
      process.exit(1);
    }
    writeFileSync(
      file,
      JSON.stringify(
        {
          version,
          srcTree,
          comparisonCommit: summary.comparison.commit,
          summarySha256: summaryDigest(rootDir),
          date: new Date().toISOString().slice(0, 10),
        },
        null,
        2,
      ) + "\n",
    );
    console.log(
      `recorded version ${version}, src tree ${srcTree}, campaign ${summary.comparison.commitShort}`,
    );
    return;
  }

  let failed = false;

  if (!args.has("--docs-only")) {
    const rec = checkReleaseBenchmarkGate({ rootDir });
    if (!rec.ok) {
      console.error(rec.message);
      failed = true;
    } else {
      console.log(rec.message);
    }
  }

  const docErrors = checkDocNumbers({ rootDir });
  if (docErrors.length > 0) {
    console.error(
      `README.md / docs/settings.md / docs/benchmarks.md headline figures drift from bench/results/summary.json:\n  - ${docErrors.join("\n  - ")}`,
    );
    failed = true;
  } else {
    console.log(
      "README.md, docs/settings.md and docs/benchmarks.md headline figures match bench/results/summary.json",
    );
  }

  if (failed) {
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
