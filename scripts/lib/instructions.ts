// Counts the processor instructions of the cases in scripts/count-case.ts. It needs Linux with `perf`, and a processor
// whose counters can be read.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The cases, with as many turns as take a few tenths of a second. */
export const TURNS: Readonly<Record<string, number>> = {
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
const own = Object.entries(process.env).filter(([name]) => !name.startsWith("SWARMAIL_"));
// Compiling and collecting garbage in other threads makes the count differ from run to run.
const env = {
  ...Object.fromEntries(own),
  BUN_JSC_useConcurrentJIT: "0",
  BUN_JSC_useConcurrentGC: "0",
  BUN_JSC_numberOfGCMarkers: "1",
};

/** The cores in a list such as "0-3,8". */
export const coresIn = (list: string): number[] =>
  list.split(",").flatMap((range) => {
    const [first = 0, last = first] = range.split("-").map(Number);
    return Array.from({ length: last - first + 1 }, (_, index) => first + index);
  });

/** Up to 8 of the cores that this process may use. */
export const countingCores = (): number[] =>
  coresIn(
    /^Cpus_allowed_list:\s*(.+)$/m.exec(readFileSync("/proc/self/status", "utf8"))?.[1] ?? "0",
  ).slice(0, 8);

/** Builds the modules of the version in `source` without comments and spaces, as they are in the binary. */
export async function buildModules(source: string, outdir: string): Promise<void> {
  await Bun.build({
    entrypoints: MODULES.map((file) => join(source, "src", file)),
    outdir,
    target: "bun",
    splitting: true,
    minify: { whitespace: true },
  });
}

/** The instructions of one process that prepares `name` with the modules in `dist` and repeats it `turns` times. */
export async function countInstructions(
  dist: string,
  name: string,
  turns: number,
  core: number,
): Promise<number> {
  // On one core: a processor with two kinds of them has a counter for each, and `perf` guesses when a process moves.
  // So `perf` itself starts on that core.
  const perf = ["taskset", "-c", String(core), "perf", "stat", "-x,", "-e", "instructions:u"];
  const script = join(import.meta.dir, "../count-case.ts");
  const command = [process.execPath, script, dist, name, String(turns)];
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

/** Runs the jobs, one at a time on each of the cores. */
export async function onEachCore(
  jobs: readonly ((core: number) => Promise<void>)[],
): Promise<void> {
  const left = [...jobs];
  await Promise.all(
    countingCores().map(async (core) => {
      for (let job = left.shift(); job !== undefined; job = left.shift()) {
        await job(core);
      }
    }),
  );
}
