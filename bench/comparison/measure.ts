// Cross-product comparison of local agent-mail servers, measured with standard tools. One run has two stages:
// 1. Arms: each product alone on empty storage, three alternating rounds. Idle memory and CPU, the 250-message load
//    and output identity checks; then Tinybench latency and oha load for fetch, list, search (where the product has
//    it) and send; then a stored-message count.
// 2. Startup: hyperfine times start-to-healthy for every product through startup.ts.
// Run it on an otherwise idle Linux machine; README.md in this directory has the setup and the limits.
// Usage: bun measure.ts <output-dir> <product>...   (products.ts lists the variables that locate each server)
//        bun measure.ts --arm <product> <output-dir>
//        bun measure.ts --startup <output-dir> <product>...   (the startup stage alone, to repeat it)
// OHA_BIN names oha when it is not on PATH. BENCH_LOAD_CPUS (a taskset list, such as 8-15) pins the oha processes,
// so on a processor with fast and slow cores the load generator can leave the fast ones to the server.
// BENCH_PROBE=1 skips the idle waits and shrinks every stage for correctness probes; its timings are not results.
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { join, resolve } from "node:path";
import { Bench } from "tinybench";
import {
  AGENTS,
  EXPECTED_HITS,
  PORT,
  SEED_MESSAGES,
  call,
  fileHash,
  hash,
  identity,
  initialize,
  product,
  request,
  seed,
  seedMessages,
  settle,
  start,
  stop,
  tree,
  treeCpu,
  treeFds,
  treeKb,
  treeThreads,
  withTarget,
  type Op,
  type Product,
  type Req,
} from "./products.ts";

const PROBE = process.env.BENCH_PROBE === "1";
const OHA = process.env.OHA_BIN ? resolve(process.env.OHA_BIN) : "oha";
const LOAD_CPUS = process.env.BENCH_LOAD_CPUS;
const WARMUPS = 10;
// Fixed call counts keep every product's store the same size: reads run first, and send runs last.
const CALLS = PROBE ? 30 : 300;
const CLIENTS = 8;
const REQUESTS = PROBE ? 80 : 1000;
const OPS: Op[] = ["fetch", "list", "search", "send"];

/** Response bytes for one request, so oha's byte count can show every loaded response was the same. */
async function responseBytes(base: string, req: Req) {
  const response = await fetch(`${base}${req.path}`, {
    method: req.method,
    headers: req.headers,
    body: req.body,
  });
  return (await response.arrayBuffer()).byteLength;
}

/**
 * Loads one operation from CLIENTS parallel oha processes, one connection and one MCP session each, as separate
 * clients would. mcp_agent_mail serves one connection at a time within a session and leaves the others waiting, so
 * a single oha process with eight connections on one session would measure a hang. Requests per second is the total
 * over the slowest process's elapsed time.
 */
async function oha(base: string, reqs: Req[], out: string) {
  const each = REQUESTS / CLIENTS;
  const began = performance.now();
  const runs = await Promise.all(
    reqs.map(async (req, client) => {
      const file = `${out}-${client}.json`;
      const argv = [
        ...(LOAD_CPUS ? ["taskset", "-c", LOAD_CPUS] : []),
        OHA,
        "-n",
        String(each),
        "-c",
        "1",
        "-t",
        "60s",
        "--no-tui",
        "--output-format",
        "json",
        "-o",
        file,
        "-m",
        req.method,
        ...Object.entries(req.headers).flatMap(([k, v]) => ["-H", `${k}: ${v}`]),
        ...(req.body ? ["-d", req.body] : []),
        `${base}${req.path}`,
      ];
      const run = Bun.spawn(argv, { stdout: "ignore", stderr: "pipe" });
      if ((await run.exited) !== 0) {
        throw new Error(`oha exited ${run.exitCode}: ${await new Response(run.stderr).text()}`);
      }
      return JSON.parse(readFileSync(file, "utf8"));
    }),
  );
  const statuses: Record<string, number> = {};
  const errors: Record<string, number> = {};
  for (const run of runs) {
    for (const [code, n] of Object.entries(run.statusCodeDistribution ?? {})) {
      statuses[code] = (statuses[code] ?? 0) + Number(n);
    }
    for (const [error, n] of Object.entries(run.errorDistribution ?? {})) {
      errors[error] = (errors[error] ?? 0) + Number(n);
    }
  }
  return {
    statuses,
    errors,
    bytes: runs.reduce((sum, run) => sum + run.summary.totalData, 0),
    seconds: Math.max(...runs.map((run) => run.summary.total)),
    // Includes starting the oha processes; an upper bound on the elapsed time.
    wall_seconds: (performance.now() - began) / 1000,
  };
}

/** Which build of a server ran, so summarize.ts can refuse a run whose servers changed between stages. */
const build = (p: Product, binary: string) => ({
  identity: p.identity(),
  binary_sha256: binary.startsWith("/") ? fileHash(binary) : null,
});

async function arm(name: string, output: string) {
  const p = product(name);
  const ops = OPS.filter((op) => op !== "search" || p.search);
  const s = await start(p, output, PORT);
  const metrics: Record<string, number> = { ready_ms: s.readyMs };
  const loads: Record<string, unknown> = {};
  try {
    const pid = s.server.pid;
    // Probes wait too: mcp_agent_mail_rust rebuilds its search index about 8 seconds after launch, and a rebuild during
    // the search load changes the size of its responses.
    await settle(p, s.base);
    await Bun.sleep(PROBE ? 0 : 10_000);
    metrics.idle_rss_mib = treeKb(pid, "VmRSS") / 1024;
    metrics.idle_threads = treeThreads(pid);
    metrics.idle_processes = tree(pid).length;
    metrics.idle_fds = treeFds(pid);
    const idleCpu = treeCpu(pid);
    await Bun.sleep(PROBE ? 0 : 60_000);
    metrics.idle_cpu_ms_per_minute = (treeCpu(pid) - idleCpu) * 1000;

    const session = p.mcp ? await initialize(s.base, p.mcpPath, p.auth?.()) : null;
    const clients = p.mcp
      ? await Promise.all(
          Array.from({ length: CLIENTS }, () => initialize(s.base, p.mcpPath, p.auth?.())),
        )
      : Array.from({ length: CLIENTS }, () => null);
    // Servers that issue sessions must give every client its own; Swarmail issues none.
    if (
      session !== null &&
      (clients.some((id) => id === null) || new Set([session, ...clients]).size !== CLIENTS + 1)
    ) {
      throw new Error("MCP clients did not receive independent sessions");
    }
    const signatures = await withTarget({ base: s.base, session, mcpPath: p.mcpPath }, async () => {
      metrics.seed_ms = await seed(p);
      const found = await identity(p);
      const loadCpu = treeCpu(pid);

      // Latency: one sequential client, a fixed number of calls per operation (time 0 lifts the time budget).
      const sendIds: unknown[] = [];
      const bench = new Bench({
        name: p.label,
        iterations: CALLS,
        time: 0,
        warmupIterations: WARMUPS,
        warmupTime: 0,
        throws: true,
      });
      for (const op of ops) {
        const req = request(p, op);
        bench.add(op, async () => {
          const value = await call(req);
          if (op === "send") {
            sendIds.push(p.sendId(value));
          }
        });
      }
      await bench.run();
      console.log(p.label);
      console.table(bench.table());
      for (const task of bench.tasks) {
        const result = task.result;
        if (result.state !== "completed") {
          throw new Error(`${task.name}: Tinybench ended ${result.state}`);
        }
        const { latency } = result;
        if (latency.samplesCount !== CALLS) {
          throw new Error(`${task.name}: ${latency.samplesCount} samples, expected ${CALLS}`);
        }
        metrics[`${task.name}_p50_ms`] = latency.p50;
        metrics[`${task.name}_avg_ms`] = latency.mean;
        metrics[`${task.name}_p99_ms`] = latency.p99;
      }
      if (new Set(sendIds.map(String)).size !== WARMUPS + CALLS) {
        throw new Error(`Sends returned ${new Set(sendIds.map(String)).size} unique IDs`);
      }

      // Load: every operation from CLIENTS oha processes, after the latency calls, so each store holds the same
      // messages when it is loaded.
      for (const op of ops) {
        const req = request(p, op);
        const reqs = clients.map((id) =>
          withTarget({ base: s.base, session: id, mcpPath: p.mcpPath }, () => request(p, op)),
        );
        const bytes = op === "send" ? null : await responseBytes(s.base, req);
        const result = await oha(s.base, reqs, join(output, `oha-${op}`));
        const ok = Object.entries(result.statuses)
          .filter(([code]) => code.startsWith("2"))
          .reduce((sum, [, n]) => sum + n, 0);
        if (ok !== REQUESTS || Object.keys(result.errors).length > 0) {
          throw new Error(`${op}: oha saw ${JSON.stringify(result)}`);
        }
        // A JSON-RPC error still returns 200, so every read response must have the verified response's size.
        if (bytes !== null && result.bytes !== bytes * REQUESTS) {
          throw new Error(
            `${op}: oha received ${result.bytes} bytes, expected ${REQUESTS} x ${bytes}`,
          );
        }
        metrics[`${op}_rps`] = REQUESTS / result.seconds;
        loads[op] = {
          requests: REQUESTS,
          clients: CLIENTS,
          seconds: result.seconds,
          wall_seconds: result.wall_seconds,
          response_bytes: bytes,
        };
      }
      metrics.load_cpu_seconds = treeCpu(pid) - loadCpu;
      return found;
    });
    metrics.peak_rss_mib = treeKb(pid, "VmHWM") / 1024;
    metrics.final_fds = treeFds(pid);
    await stop(s.server);
    // Each send stores one message: the seed, the latency warmups and calls, and every loaded send.
    const stored = p.count(output);
    const expected = SEED_MESSAGES + WARMUPS + CALLS + REQUESTS;
    if (stored !== expected) {
      throw new Error(`Stored ${stored} messages, expected ${expected}`);
    }
    const record = {
      product: name,
      binary: s.argv[0],
      ...build(p, s.argv[0]!),
      bun: Bun.version,
      oha: spawnSync(OHA, ["--version"], { encoding: "utf8" }).stdout.trim(),
      tinybench: JSON.parse(
        readFileSync(join(import.meta.dir, "../../node_modules/tinybench/package.json"), "utf8"),
      ).version,
      corpus: {
        agents: AGENTS.length,
        seed_messages: SEED_MESSAGES,
        expected_hits: EXPECTED_HITS,
        sha256: hash({ AGENTS, seedMessages }),
      },
      signatures: {
        ...signatures,
        stored_messages: stored,
        distinct_mcp_sessions: session === null ? 0 : new Set([session, ...clients]).size,
      },
      latency: { warmups: WARMUPS, calls: CALLS, clients: 1 },
      loads,
      metrics,
      shutdown_exit: s.server.exitCode,
    };
    writeFileSync(join(output, "result.json"), JSON.stringify(record, null, 2) + "\n");
    console.log(JSON.stringify({ output, product: name, metrics }));
  } finally {
    await stop(s.server);
  }
}

/** Load, memory and swap every 30 seconds, so a contested stretch shows in the record. */
function sampleLoad(path: string) {
  const sample = () => {
    const meminfo = readFileSync("/proc/meminfo", "utf8");
    const kb = (key: string) => Number(meminfo.match(new RegExp(`^${key}:\\s+(\\d+)`, "m"))![1]);
    appendFileSync(
      path,
      JSON.stringify({
        at: new Date().toISOString(),
        load: loadavg(),
        available_gib: kb("MemAvailable") / 1048576,
        swap_used_mib: (kb("SwapTotal") - kb("SwapFree")) / 1024,
      }) + "\n",
    );
  };
  sample();
  return setInterval(sample, 30_000);
}

function stage(argv: string[], out: string) {
  const run = Bun.spawnSync(argv, { stdout: Bun.file(out), stderr: "inherit" });
  if (run.exitCode !== 0) {
    console.error(`Failed ${argv.slice(0, 3).join(" ")} (exit ${run.exitCode}); continuing`);
  }
  return run.exitCode;
}

/** Startup stage: the wrapper with no server is its own row, so the wrapper's cost is measured, not assumed. */
function startupStage(output: string, products: string[]) {
  const startup = join(output, "startup");
  mkdirSync(output, { recursive: true });
  mkdirSync(startup);
  const wrapper = join(import.meta.dir, "startup.ts");
  const storage = join(startup, "storage");
  // hyperfine -N splits each command like a shell does, so paths with spaces need quotes.
  const command = (...argv: string[]) =>
    [process.execPath, wrapper, ...argv].map((a) => `'${a}'`).join(" ");
  writeFileSync(
    join(startup, "builds.json"),
    JSON.stringify(
      Object.fromEntries(
        products.map((name) => {
          const p = product(name);
          return [name, build(p, p.command(storage, PORT).argv[0]!)];
        }),
      ),
      null,
      2,
    ) + "\n",
  );
  return stage(
    [
      "hyperfine",
      "-N",
      "--warmup",
      "3",
      "--runs",
      PROBE ? "3" : "20",
      "--export-json",
      join(startup, "hyperfine.json"),
      "--export-markdown",
      join(startup, "hyperfine.md"),
      "--style",
      "basic",
      ...["none", ...products].flatMap((name) => [
        "--prepare",
        command("--prepare", name, storage),
        "--command-name",
        name === "none" ? "wrapper only" : product(name).label,
        command(name, storage),
      ]),
    ],
    join(startup, "hyperfine.txt"),
  );
}

const args = process.argv.slice(2);
if (args[0] === "--arm") {
  await arm(args[1]!, resolve(args[2]!));
} else if (args[0] === "--startup") {
  const [, target, ...products] = args;
  products.forEach(product);
  process.exitCode = startupStage(resolve(target!), products) ?? 1;
} else if (import.meta.main) {
  const [target, ...products] = args;
  if (!target || products.length === 0) {
    throw new Error("requires output-dir and at least one product");
  }
  products.forEach(product);
  const output = resolve(target);
  // Refuse an existing directory so failed attempts keep their evidence.
  mkdirSync(output);
  const sampler = sampleLoad(join(output, "load.jsonl"));
  const exits: Record<string, number | null> = {};
  for (const round of [1, 2, 3]) {
    const order = round === 2 ? products.toReversed() : products;
    for (const name of order) {
      const directory = join(output, `${round}-${name}`);
      mkdirSync(directory);
      const run = Bun.spawn(
        [
          "/usr/bin/time",
          "-v",
          "-o",
          join(directory, "time.txt"),
          process.execPath,
          import.meta.path,
          "--arm",
          name,
          directory,
        ],
        { stdout: Bun.file(join(directory, "arm.out")), stderr: "inherit" },
      );
      exits[`${round}-${name}`] = await run.exited;
      writeFileSync(join(directory, "exit.txt"), `${exits[`${round}-${name}`]}\n`);
      console.log(`${round}-${name} exit ${exits[`${round}-${name}`]}`);
    }
  }

  exits.startup = startupStage(output, products);

  clearInterval(sampler);
  writeFileSync(join(output, "exits.json"), JSON.stringify(exits, null, 2) + "\n");
}
