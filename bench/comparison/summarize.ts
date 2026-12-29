// Turns a measured run into the figures the docs quote. It replaces "comparison" in bench/results/summary.json,
// writes every round's metrics to bench/results/comparison-rounds.json, and prints the tables docs/benchmarks.md
// shows. `bun run check:docs` then compares the docs with summary.json.
// Usage: bun bench/comparison/summarize.ts <run-dir> <release> <YYYY-MM-DD>   (release: the Swarmail version measured)
// It refuses a run in which a server's build changed, or whose Swarmail was not built from the release's tag.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  fmtBenchSummary,
  type BenchmarkSummary,
  type ServerMetrics,
} from "../check-benchmarked.ts";
import { sourceHash } from "../../scripts/build.ts";
import { product } from "./products.ts";

const [run, release, measuredDate] = process.argv.slice(2);
if (!run || !release || !/^\d{4}-\d\d-\d\d$/.test(measuredDate ?? "")) {
  throw new Error("Usage: bun bench/comparison/summarize.ts <run-dir> <release> <YYYY-MM-DD>");
}
const root = fileURLToPath(new URL("../..", import.meta.url));
const read = (path: string) => JSON.parse(readFileSync(join(run, path), "utf8"));
const median = (values: number[]) => {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** Driver name to its key in summary.json, Swarmail first and then alphabetical, as the docs list them. */
const SERVERS = {
  swarmail: "swarmail",
  agentbus: "agentbus",
  inbox: "agent-inbox",
  python: "mcp_agent_mail",
  rust: "mcp_agent_mail_rust",
  relay: "project-relay",
} as const;
const OPS = ["send", "fetch", "list", "search"] as const;

type Build = { identity: string; binary_sha256: string | null };
type Round = {
  round: string;
  metrics: Record<string, number>;
  bun: string;
  build: Build;
  workload: BenchmarkSummary["comparison"]["workload"];
};
const rounds: Record<string, Round[]> = {};
for (const dir of readdirSync(run)
  .filter((d) => /^\d-/.test(d))
  .sort()) {
  const result = read(`${dir}/result.json`);
  const { product: name, metrics, bun, corpus, signatures, latency } = result;
  if (latency.calls !== 300) {
    throw new Error(
      `${dir} is a probe or a changed workload: ${latency.calls} calls, expected 300`,
    );
  }
  const workload = {
    agents: corpus.agents,
    seedMessages: corpus.seed_messages,
    finalMessages: signatures.stored_messages,
  };
  (rounds[name] ??= []).push({ round: dir, metrics, bun, build: result, workload });
}
const roundsOf = (name: string) => {
  const found = rounds[name];
  if (found?.length !== 3) {
    throw new Error(`${name}: ${found?.length ?? 0} rounds, expected 3`);
  }
  return found;
};

// Every round and the startup stage must have run the same build of a server.
const startupBuilds: Record<string, Build> = read("startup/builds.json");
for (const name of Object.keys(SERVERS)) {
  const builds = [...roundsOf(name).map((r) => r.build), startupBuilds[name]].map(
    (b) => `${b?.identity} (sha256 ${b?.binary_sha256})`,
  );
  if (new Set(builds).size !== 1) {
    throw new Error(
      `${name}: rounds 1 to 3 and startup ran different builds: ${builds.join(", ")}`,
    );
  }
}

const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
// A release is measured after its version lands and before its tag, so without a tag it is this checkout's commit.
const isTagged = git("tag", "--list", `v${release}`) !== "";
if (!isTagged && JSON.parse(git("show", "HEAD:package.json")).version !== release) {
  throw new Error(`There is no tag v${release}, and HEAD has another version`);
}
const commit = git("rev-parse", isTagged ? `v${release}^{commit}` : "HEAD");
// `swarmail version` prints a hash of the source, lockfile, build flags and Bun version it was compiled from, so a
// match proves both the commit and the compiler that the docs name.
const { bun: runtime, build: measured } = roundsOf("swarmail")[0]!;
const source = mkdtempSync(join(tmpdir(), "swarmail-release-"));
try {
  const archive = join(source, "release.tar");
  git("archive", "-o", archive, commit, "src", "scripts", "package.json", "bun.lock");
  execFileSync("tar", ["-xf", archive, "-C", source]);
  const expected = sourceHash(source, runtime);
  if (measured.identity !== expected) {
    throw new Error(
      `The run measured Swarmail build ${measured.identity}, but ${commit} compiled with Bun ${runtime} is ${expected}`,
    );
  }
} finally {
  rmSync(source, { recursive: true, force: true });
}

const values = (name: string, key: string) =>
  roundsOf(name).flatMap(({ metrics }) => (key in metrics ? [metrics[key]!] : []));
const mid = (name: string, key: string) => median(values(name, key));

// Hyperfine 2 (schema_version 2) keeps the statistics under summary.time_wall_clock and the label under name.
const hyperfine = read("startup/hyperfine.json");
const startup = new Map<string, ServerMetrics["startupHyperfineMs"]>(
  hyperfine.results.map((r: any) => {
    const [label, wall] =
      hyperfine.schema_version === 2 ? [r.name, r.summary.time_wall_clock] : [r.command, r];
    const ms = (seconds: number) => Number((seconds * 1000).toFixed(1));
    return [
      label,
      { mean: ms(wall.mean), sd: ms(wall.stddev), min: ms(wall.min), max: ms(wall.max) },
    ];
  }),
);
const startupOf = (label: string) => {
  const found = startup.get(label);
  if (!found) {
    throw new Error(`hyperfine has no row for ${label}`);
  }
  return found;
};

/** Trims float noise and keeps enough digits that the tables round once, from the measured value. */
const trim = (v: number) => Number(v.toPrecision(7));
const servers: Record<string, ServerMetrics> = {};
for (const [name, id] of Object.entries(SERVERS)) {
  const perOp = (suffix: string) => {
    const of = (op: string) => trim(mid(name, `${op}_${suffix}`));
    return {
      send: of("send"),
      fetch: of("fetch"),
      list: of("list"),
      search: product(name).search ? of("search") : null,
    };
  };
  servers[id] = {
    // The asterisk points at the note on what agent-inbox does differently.
    benchName: name === "inbox" ? "agent-inbox*" : product(name).label,
    inReadmeCharts: name !== "inbox",
    startupHyperfineMs: startupOf(product(name).label),
    readyInProcessMs: trim(mid(name, "ready_ms")),
    idleMemoryMiB: trim(mid(name, "idle_rss_mib")),
    idleCpuMsPerMin: Math.round(mid(name, "idle_cpu_ms_per_minute")),
    seedLoadMs: trim(mid(name, "seed_ms")),
    latencyMs: perOp("p50_ms"),
    throughputRps: perOp("rps"),
    timedCpuSec: trim(mid(name, "load_cpu_seconds")),
    peakMemoryMiB: trim(mid(name, "peak_rss_mib")),
  };
}

/** The widest gap between a server's fastest and slowest round, as a share of its median. */
const spread = Object.keys(SERVERS)
  .flatMap((name) => OPS.map((op) => ({ name, op, all: values(name, `${op}_rps`) })))
  .filter(({ all }) => all.length > 0)
  .map(({ name, op, all }) => {
    const [min, max] = [Math.min(...all), Math.max(...all)];
    return { name, op, min, max, pct: Math.round(((max - min) / median(all)) * 100) };
  })
  .toSorted((a, b) => b.pct - a.pct)[0]!;

const summaryPath = join(root, "bench/results/summary.json");
const summary = JSON.parse(readFileSync(summaryPath, "utf8")) as BenchmarkSummary;
summary.comparison = {
  measuredDate: measuredDate!,
  release,
  commit,
  commitShort: commit.slice(0, 7),
  runtime: `Bun ${runtime}`,
  workload: roundsOf("swarmail")[0]!.workload,
  rpsRoundVariationPct: spread.pct,
  hyperfineWrapperMs: startupOf("wrapper only"),
  servers,
};
writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + "\n");
writeFileSync(
  join(root, "bench/results/comparison-rounds.json"),
  JSON.stringify(
    {
      release,
      measuredDate,
      rounds: Object.fromEntries(
        Object.entries(SERVERS).map(([name, id]) => [
          id,
          roundsOf(name).map(({ metrics }) =>
            Object.fromEntries(Object.entries(metrics).map(([k, v]) => [k, trim(v)])),
          ),
        ]),
      ),
    },
    null,
    2,
  ) + "\n",
);

// The tables for docs/benchmarks.md.
const ours = servers.swarmail!;
const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
const table = (head: string[], body: string[][]) =>
  [row(head), row(head.map(() => "---")), ...body.map(row)].join("\n");
const times = (ratio: number) => (ratio >= 9.95 ? `${Math.round(ratio)}×` : `${ratio.toFixed(1)}×`);
const all = Object.values(servers);
const summaryRow = (
  label: string,
  unit: string,
  get: (s: ServerMetrics) => number | null,
  higherIsBetter = false,
) => [
  `${label} ${higherIsBetter ? "↑" : "↓"}`,
  ...all.map((s) => {
    const [value, base] = [get(s), get(ours)!];
    if (value === null) {
      return "no search tool";
    }
    const text = `${unit === "ms/min" ? value : fmtBenchSummary(value)} ${unit}`;
    if (s === ours || value === 0 || base === 0) {
      return text;
    }
    const note = label.startsWith("CPU for") && s.latencyMs.search === null ? "†" : "";
    return `${text} (${times(higherIsBetter ? base / value : value / base)})${note}`;
  }),
];
console.log(
  table(
    ["", ...all.map((s) => (s === ours ? `**${s.benchName}**` : s.benchName))],
    [
      summaryRow("Startup to healthy (hyperfine)", "ms", (s) => s.startupHyperfineMs.mean),
      summaryRow("Ready, timed in-process", "ms", (s) => s.readyInProcessMs),
      summaryRow("Idle memory (RSS)", "MiB", (s) => s.idleMemoryMiB),
      summaryRow("Idle CPU", "ms/min", (s) => s.idleCpuMsPerMin),
      summaryRow("Load 250 seed messages", "ms", (s) => s.seedLoadMs),
      summaryRow("Send, p50", "ms", (s) => s.latencyMs.send),
      summaryRow("Fetch inbox, p50", "ms", (s) => s.latencyMs.fetch),
      summaryRow("List agents, p50", "ms", (s) => s.latencyMs.list),
      summaryRow("Search, p50", "ms", (s) => s.latencyMs.search),
      summaryRow("Send, 8 clients", "req/s", (s) => s.throughputRps.send, true),
      summaryRow("Fetch inbox, 8 clients", "req/s", (s) => s.throughputRps.fetch, true),
      summaryRow("List agents, 8 clients", "req/s", (s) => s.throughputRps.list, true),
      summaryRow("Search, 8 clients", "req/s", (s) => s.throughputRps.search, true),
      summaryRow("CPU for the timed calls", "s", (s) => s.timedCpuSec),
      summaryRow("Peak memory (RSS)", "MiB", (s) => s.peakMemoryMiB),
    ],
  ),
);
const range = (name: string, key: string) => {
  const found = values(name, key);
  return found.length
    ? `${fmtBenchSummary(Math.min(...found))} to ${fmtBenchSummary(Math.max(...found))}`
    : "no search tool";
};
const label = (name: string) =>
  name === "swarmail" ? `**${product(name).label}**` : product(name).label;
for (const [title, key] of [
  ["p50, ms", "p50_ms"],
  ["p99, ms", "p99_ms"],
  ["requests per second, 8 clients", "rps"],
] as const) {
  console.log(`\nLowest and highest round, ${title}:\n`);
  console.log(
    table(
      ["Server", "Send", "Fetch inbox", "List agents", "Search"],
      Object.keys(SERVERS).map((name) => [
        label(name),
        ...OPS.map((op) => range(name, `${op}_${key}`)),
      ]),
    ),
  );
}
console.log("\nhyperfine, ms:\n");
console.log(
  table(
    ["Server", "Mean", "Standard deviation", "Range"],
    [...startup].map(([name, s]) => [
      name === "Swarmail" ? `**${name}**` : name,
      s.mean.toFixed(1),
      s.sd.toFixed(1),
      `${s.min.toFixed(1)} to ${s.max.toFixed(1)}`,
    ]),
  ),
);
console.log(
  `\nWidest spread between rounds: ${product(spread.name).label} ${spread.op}, ${fmtBenchSummary(spread.min)} to ${fmtBenchSummary(spread.max)} req/s (${spread.pct}%)`,
);
