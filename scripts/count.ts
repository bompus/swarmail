// Counts the processor instructions of each case and compares them with the last release: `bun scripts/count.ts [tag]`.
// Unlike a time, the count hardly depends on what else the computer does, so it shows a loss of a few percent. It needs
// Linux with `perf`, and a processor whose counters can be read.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import accepted from "./count-accepted.json";

/** A case may take this much more than in the last release. */
const LIMIT = 0.03;
/** Loading and starting take one turn, and grow with every feature. */
const START_LIMIT = 0.1;
const RUNS = 3;
/** What is over the limit is counted again, this many times. */
const MORE_RUNS = 7;
/** The cases of scripts/count-case.ts, with as many turns as take a few tenths of a second. */
const TURNS: Readonly<Record<string, number>> = {
  "start the server": 1,
  "load the wake hook": 1,
  "load the commit guard": 1,
  "load the mail command": 1,
  "list tools": 2000,
  "send a message": 2000,
  "read an inbox": 1500,
  "search messages": 1500,
  "list agents": 3000,
  "reserve paths": 2000,
  "start a session": 1500,
};
const MODULES = ["server.ts", "wake-hook.ts", "guard.ts", "mail.ts"];
// Compiling and collecting garbage in other threads makes the count differ from run to run.
const env = {
  ...process.env,
  BUN_JSC_useConcurrentJIT: "0",
  BUN_JSC_useConcurrentGC: "0",
  BUN_JSC_numberOfGCMarkers: "1",
};

/** Up to 8 of the cores that this process may use: "0-3,8" is 0, 1, 2, 3 and 8. */
const cores = (
  /^Cpus_allowed_list:\s*(.+)$/m.exec(readFileSync("/proc/self/status", "utf8"))?.[1] ?? "0"
)
  .split(",")
  .flatMap((range) => {
    const [first = 0, last = first] = range.split("-").map(Number);
    return Array.from({ length: last - first + 1 }, (_, index) => first + index);
  })
  .slice(0, 8);

const root = join(import.meta.dir, "..");
const run = (...command: string[]): string => {
  const child = Bun.spawnSync(command, { cwd: root, stderr: "pipe" });
  if (!child.success) {
    throw new Error(`${command.join(" ")}: ${child.stdout.toString()}${child.stderr.toString()}`);
  }
  return child.stdout.toString().trim();
};

const tag = process.argv[2] ?? run("git", "describe", "--tags", "--abbrev=0", "--match=v*");
const work = mkdtempSync(join(tmpdir(), "swarmail-count-"));

/** Builds the modules without comments and spaces, as they are in the binary, and returns their folder. */
async function build(name: string, source: string): Promise<string> {
  const outdir = join(work, name);
  await Bun.build({
    entrypoints: MODULES.map((file) => join(source, "src", file)),
    outdir,
    target: "bun",
    splitting: true,
    minify: { whitespace: true },
  });
  return outdir;
}

/** The instructions of one process. */
async function count(command: readonly string[], core: number): Promise<number> {
  // On one core: a processor with two kinds of them has a counter for each, and `perf` guesses when a process moves.
  // So `perf` itself starts on that core.
  const perf = ["taskset", "-c", String(core), "perf", "stat", "-x,", "-e", "instructions:u"];
  const child = Bun.spawn([...perf, ...command], { env, stdout: "ignore", stderr: "pipe" });
  const text = await new Response(child.stderr).text();
  const counts = text.split("\n").map((line) => Number(/^(\d+),/.exec(line)?.[1] ?? 0));
  const most = Math.max(...counts);
  // Some virtual computers have a counter that stays 0.
  if ((await child.exited) !== 0 || most === 0) {
    throw new Error(`perf counted nothing: ${text}`);
  }
  return most;
}

try {
  const released = join(work, "source");
  mkdirSync(released);
  run("git", "archive", `--output=${released}.tar`, tag, "src", "package.json", "tsconfig.json");
  run("tar", "-xf", `${released}.tar`, "-C", released);
  const dists = { before: await build("before", released), now: await build("now", root) };
  const cases = Object.entries(TURNS).map(([key, turns]) => ({
    key,
    turns,
    before: { all: [] as number[], start: [] as number[] },
    now: { all: [] as number[], start: [] as number[] },
  }));
  type Case = (typeof cases)[number];
  const measure = async (some: Case[], runs: number): Promise<void> => {
    const jobs = Array.from({ length: runs }, () =>
      some.flatMap((it) =>
        (["before", "now"] as const).flatMap((side) =>
          (["all", "start"] as const).map((part) => ({ it, side, part })),
        ),
      ),
    ).flat();
    const worker = async (core: number): Promise<void> => {
      for (let job = jobs.shift(); job !== undefined; job = jobs.shift()) {
        const { it, side, part } = job;
        const turns = part === "start" ? "0" : String(it.turns);
        const script = join(import.meta.dir, "count-case.ts");
        const command = [process.execPath, script, dists[side], it.key, turns];
        it[side][part].push(await count(command, core));
      }
    };
    await Promise.all(cores.map(worker));
  };

  // Under the tag that they were accepted against, so that they end with the next release.
  const byTag: Readonly<Record<string, Readonly<Record<string, number>>>> = accepted;
  const limits = byTag[tag] ?? {};
  const unknown = Object.keys(limits).filter((key) => !(key in TURNS));
  if (unknown.length > 0) {
    throw new Error(
      `scripts/count-accepted.json has cases that do not exist: ${unknown.join("; ")}`,
    );
  }
  /** The turns alone: starting Bun and preparing the case is left out. */
  const turnsIn = ({ all, start }: Case["now"]): number[] =>
    all.map((one) => one - Math.min(...start));
  const changeOf = ({ before, now }: Case): number =>
    Math.min(...turnsIn(now)) / Math.min(...turnsIn(before)) - 1;
  // Bun can compile the same code in another way now and then, so every run has to be over every run of the last
  // release.
  const limitOf = ({ key, turns }: Case): number =>
    limits[key] ?? (turns === 1 ? START_LIMIT : LIMIT);
  const isSlower = (it: Case): boolean =>
    changeOf(it) > limitOf(it) && Math.min(...turnsIn(it.now)) > Math.max(...turnsIn(it.before));
  await measure(cases, RUNS);
  await measure(cases.filter(isSlower), MORE_RUNS);

  console.log(`Instructions against ${tag}, the lowest of ${RUNS} runs or more:`);
  for (const it of cases) {
    const change = `${(changeOf(it) * 100).toFixed(1).padStart(6)}%`;
    console.log(`${it.key.padEnd(24)} ${change}${isSlower(it) ? "  MORE" : ""}`);
  }
  const slower = cases.filter(isSlower).map(({ key }) => key);
  if (slower.length > 0) {
    console.error(
      `\nThe cases with MORE do more work than in ${tag}, over the limit of ${LIMIT * 100}% (${START_LIMIT * 100}% to load or start) or their own. Make them faster. If the work is needed, measure the time too, and put each case with its own limit in scripts/count-accepted.json, such as { "${tag}": { "${slower[0]}": 0.05 } }.`,
    );
    process.exitCode = 1;
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
